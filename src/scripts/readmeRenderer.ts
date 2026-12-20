import type { GitHubProject } from './githubProjects';

export interface ReadmeSpecBadge {
  label: string;
  value: string;
  href?: string;
}

export interface ReadmeTocItem {
  id: string;
  text: string;
  level: number;
}

export interface RenderedReadme {
  fragment: DocumentFragment;
  toc: ReadmeTocItem[];
  specs: ReadmeSpecBadge[];
  subtitle: string;
  logoUrl: string | null;
}

function slugify(text: string, used: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 64) || 'section';
  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  return /^https?:\/\//i.test(trimmed);
}

function resolveRepoAssetUrl(raw: string, project: GitHubProject): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('#')) return trimmed;
  const cleaned = trimmed.replace(/^\.\//, '').replace(/^\/+/, '');
  return `https://raw.githubusercontent.com/${project.fullName}/${encodeURIComponent(project.defaultBranch || 'main')}/${cleaned}`;
}

function resolveRepoLinkUrl(raw: string, project: GitHubProject): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('#')) return trimmed;
  const cleaned = trimmed.replace(/^\.\//, '').replace(/^\/+/, '');
  return `https://github.com/${project.fullName}/blob/${encodeURIComponent(project.defaultBranch || 'main')}/${cleaned}`;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function parseShieldsBadge(imgUrl: string, fallbackLabel: string, href?: string): ReadmeSpecBadge | null {
  if (!/img\.shields\.io\/badge\//i.test(imgUrl)) return null;
  const match = /img\.shields\.io\/badge\/([^?#]+)/i.exec(imgUrl);
  if (!match) return null;
  let body = match[1];
  try {
    body = decodeURIComponent(body);
  } catch {
    // Keep raw token if malformed encoding
  }
  const DASH_SENTINEL = '\u0000';
  const segments = body
    .replace(/--/g, DASH_SENTINEL)
    .split('-')
    .map((s) => s.split(DASH_SENTINEL).join('-'));
  if (segments.length >= 3) {
    // Last segment is typically the color token
    segments.pop();
  }
  const clean = (s: string) =>
    s.replace(/__/g, '\u0001').replace(/_/g, ' ').replace(/\u0001/g, '_').trim();
  if (segments.length >= 2) {
    const label = clean(segments[0]) || fallbackLabel;
    const value = clean(segments.slice(1).join('-'));
    if (label && value) {
      return { label, value, href: href && isSafeUrl(href) ? href : undefined };
    }
  }
  return null;
}

function stripLeadingBadgesAndExtractMeta(
  rawMarkdown: string,
  project: GitHubProject,
): {
  cleaned: string;
  specs: ReadmeSpecBadge[];
  subtitle: string;
  logoUrl: string | null;
} {
  const specs: ReadmeSpecBadge[] = [];
  let subtitle = '';
  let logoUrl: string | null = null;

  // Strip HTML comments
  let text = rawMarkdown.replace(/<!--[\s\S]*?-->/g, '');

  // Capture first <img> logo inside top header block if present
  const headSlice = text.slice(0, 1200);
  const logoMatch = /<img[^>]+src=["']([^"']+)["'][^>]*>/i.exec(headSlice);
  if (logoMatch?.[1] && !/shields\.io/i.test(logoMatch[1])) {
    logoUrl = resolveRepoAssetUrl(logoMatch[1], project);
  }

  // Extract shields.io badge metadata (supports balanced nested parens like (Blink%20%2B%20V8))
  const linkedBadgeRe =
    /\[!\[([^\]]*)\]\((https:\/\/img\.shields\.io\/badge\/(?:[^()]|\([^()]*\))+)\)\]\((?:[^()]|\([^()]*\))+\)/gi;
  text = text.replace(linkedBadgeRe, (_m, alt: string, imgUrl: string) => {
    const parsed = parseShieldsBadge(imgUrl, alt);
    if (parsed && !specs.some((s) => s.label.toLowerCase() === parsed.label.toLowerCase())) {
      specs.push(parsed);
    }
    return '';
  });

  const plainBadgeRe =
    /!\[([^\]]*)\]\((https:\/\/img\.shields\.io\/badge\/(?:[^()]|\([^()]*\))+)\)/gi;
  text = text.replace(plainBadgeRe, (_m, alt: string, imgUrl: string) => {
    const parsed = parseShieldsBadge(imgUrl, alt);
    if (parsed && !specs.some((s) => s.label.toLowerCase() === parsed.label.toLowerCase())) {
      specs.push(parsed);
    }
    return '';
  });

  // Drop any stray shields query fragments left by malformed external badge markdown
  text = text.replace(/[^\s]*\?style=for-the-badge[^\s)]*\)?/gi, '');

  // Remove HTML wrapper tags while preserving readable inner text & turning block tags into newlines
  text = text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:div|p|section|header|footer|center|details|summary|table|thead|tbody|tr|td|th|br|hr)[^>]*>/gi, '\n')
    .replace(/<img[^>]*alt=["']([^"']*)["'][^>]*src=["']([^"']+)["'][^>]*\/?>/gi, (_m, alt: string, src: string) => {
      if (/shields\.io/i.test(src)) return '';
      if (logoUrl && resolveRepoAssetUrl(src, project) === logoUrl) return '';
      return `\n![${alt}](${src})\n`;
    })
    .replace(/<img[^>]*src=["']([^"']+)["'][^>]*\/?>/gi, (_m, src: string) => {
      if (/shields\.io/i.test(src)) return '';
      if (logoUrl && resolveRepoAssetUrl(src, project) === logoUrl) return '';
      return `\n![](${src})\n`;
    })
    .replace(/<\/?(?:b|strong)>/gi, '**')
    .replace(/<\/?(?:i|em)>/gi, '*')
    .replace(/<\/?code>/gi, '`')
    .replace(/<\/?(?:sub|sup|small|span|kbd|picture|source)[^>]*>/gi, '');

  // Normalize concatenated markdown headers (common in minified READMEs)
  text = text
    .replace(/([^\n])\s*(#{1,4}\s+)/g, '$1\n\n$2')
    .replace(/\r\n/g, '\n');

  // Remove Table of Contents section (we render a sleek interactive sidebar TOC instead)
  const lines = text.split('\n');
  const filtered: string[] = [];
  let skippingToc = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^#{1,3}\s+table of contents\s*$/i.test(trimmed)) {
      skippingToc = true;
      continue;
    }
    if (skippingToc) {
      if (/^#{1,3}\s+/.test(trimmed) || /^---+$/.test(trimmed)) {
        skippingToc = false;
        if (/^---+$/.test(trimmed)) continue;
      } else {
        continue;
      }
    }
    filtered.push(rawLine);
  }

  // Pull optional subtitle from first H3 right after first H1
  const outLines: string[] = [];
  let seenH1 = false;
  for (let i = 0; i < filtered.length; i++) {
    const trimmed = filtered[i].trim();
    if (!seenH1 && /^#\s+/.test(trimmed)) {
      seenH1 = true;
      // Skip duplicate H1 title (shown prominently in the hero section)
      continue;
    }
    if (seenH1 && !subtitle && /^###\s+/.test(trimmed)) {
      subtitle = decodeEntities(trimmed.replace(/^###\s+/, '').replace(/\*\*/g, '').trim());
      continue;
    }
    outLines.push(filtered[i]);
  }

  return {
    cleaned: outLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    specs,
    subtitle,
    logoUrl,
  };
}

function appendInline(parent: HTMLElement, text: string, project: GitHubProject): void {
  const tokenRe =
    /(!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(
        document.createTextNode(decodeEntities(text.slice(lastIndex, match.index))),
      );
    }

    const token = match[0];
    if (token.startsWith('![')) {
      const m = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(token);
      if (m) {
        const src = resolveRepoAssetUrl(m[2], project);
        if (isSafeUrl(src) && !/shields\.io/i.test(src)) {
          const img = document.createElement('img');
          img.src = src;
          img.alt = decodeEntities(m[1] || `${project.name} preview`);
          img.loading = 'lazy';
          img.referrerPolicy = 'no-referrer';
          img.className = 'my-6 max-w-full rounded-lg border border-[#f5f3f0]/14 bg-[#262529]';
          img.addEventListener('error', () => img.remove());
          parent.appendChild(img);
        }
      }
    } else if (token.startsWith('[')) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (m) {
        const href = resolveRepoLinkUrl(m[2], project);
        if (isSafeUrl(href)) {
          const a = document.createElement('a');
          a.href = href;
          if (/^https?:\/\//i.test(href)) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
          }
          a.className =
            'text-[#f5f3f0] underline decoration-[#c8433b]/70 underline-offset-4 hover:decoration-[#c8433b] transition-colors';
          a.textContent = decodeEntities(m[1].replace(/\*\*/g, '').replace(/`/g, ''));
          parent.appendChild(a);
        } else {
          parent.appendChild(document.createTextNode(decodeEntities(m[1])));
        }
      }
    } else if (token.startsWith('`')) {
      const code = document.createElement('code');
      code.className =
        'px-1.5 py-0.5 rounded bg-[#f5f3f0]/10 font-mono text-[0.88em] text-[#f5f3f0]';
      code.textContent = decodeEntities(token.slice(1, -1));
      parent.appendChild(code);
    } else if (token.startsWith('**')) {
      const strong = document.createElement('strong');
      strong.className = 'font-semibold text-[#f5f3f0]';
      appendInline(strong, token.slice(2, -2), project);
      parent.appendChild(strong);
    } else if (token.startsWith('*')) {
      const em = document.createElement('em');
      em.className = 'italic text-[#f5f3f0]/90';
      appendInline(em, token.slice(1, -1), project);
      parent.appendChild(em);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(decodeEntities(text.slice(lastIndex))));
  }
}

function isTableSeparator(line: string): boolean {
  const cleaned = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = cleaned.split('|').map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

/**
 * Pure-TypeScript safe Markdown-to-DOM renderer (zero innerHTML).
 * Parses headings, lists, tables, code blocks (with copy button), blockquotes,
 * links, images, and strips shields.io badge clutter into unboxed spec metadata.
 */
export function renderReadmeSafely(rawMarkdown: string, project: GitHubProject): RenderedReadme {
  const { cleaned, specs, subtitle, logoUrl } = stripLeadingBadgesAndExtractMeta(rawMarkdown, project);
  const fragment = document.createDocumentFragment();
  const toc: ReadmeTocItem[] = [];
  const usedIds = new Map<string, number>();

  const lines = cleaned.split('\n');
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;

      const wrap = document.createElement('div');
      wrap.className = 'my-6 rounded-lg border border-[#f5f3f0]/14 bg-[#262529] overflow-hidden';

      const bar = document.createElement('div');
      bar.className = 'flex items-center justify-between px-4 py-2 border-b border-[#f5f3f0]/10';
      const langEl = document.createElement('span');
      langEl.className = 'text-xs font-mono text-[#f5f3f0]/55';
      langEl.textContent = lang || 'code';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className =
        'text-xs font-medium text-[#f5f3f0]/68 hover:text-[#f5f3f0] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c8433b] rounded px-1.5 py-0.5';
      copyBtn.textContent = 'Copy';
      const codeText = codeLines.join('\n');
      copyBtn.addEventListener('click', () => {
        void navigator.clipboard?.writeText(codeText).then(() => {
          copyBtn.textContent = 'Copied';
          window.setTimeout(() => {
            copyBtn.textContent = 'Copy';
          }, 1500);
        });
      });

      bar.append(langEl, copyBtn);

      const pre = document.createElement('pre');
      pre.className = 'p-4 overflow-x-auto text-xs sm:text-[13px] leading-relaxed font-mono text-[#f5f3f0]/88';
      const code = document.createElement('code');
      code.textContent = codeText;
      pre.appendChild(code);

      wrap.append(bar, pre);
      fragment.appendChild(wrap);
      continue;
    }

    // Horizontal rule (collapse consecutive dividers & skip divider right before H2)
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      const prevEl = fragment.lastElementChild;
      let nextIdx = i + 1;
      while (nextIdx < lines.length && !lines[nextIdx].trim()) nextIdx += 1;
      const nextTrimmed = nextIdx < lines.length ? lines[nextIdx].trim() : '';
      if (!prevEl || prevEl.tagName === 'HR' || /^#{1,2}\s+/.test(nextTrimmed)) {
        i += 1;
        continue;
      }
      const hr = document.createElement('hr');
      hr.className = 'my-10 border-t border-[#f5f3f0]/12';
      fragment.appendChild(hr);
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawTitle = headingMatch[2].replace(/\s+#*$/, '').replace(/\*\*/g, '').replace(/`/g, '').trim();
      const id = slugify(rawTitle, usedIds);
      const tag = level === 1 ? 'h2' : level === 2 ? 'h2' : level === 3 ? 'h3' : 'h4';
      const h = document.createElement(tag);
      h.id = id;
      if (level <= 2) {
        h.className =
          'mt-12 mb-4 pt-8 border-t border-[#f5f3f0]/12 first:mt-0 first:pt-0 first:border-t-0 text-xl sm:text-2xl font-bold tracking-[-0.025em] text-[#f5f3f0] scroll-mt-24';
        toc.push({ id, text: decodeEntities(rawTitle), level: 2 });
      } else if (level === 3) {
        h.className =
          'mt-8 mb-3 text-base sm:text-lg font-semibold tracking-[-0.015em] text-[#f5f3f0] scroll-mt-24';
      } else {
        h.className = 'mt-6 mb-2 text-sm font-semibold text-[#f5f3f0]/92 scroll-mt-24';
      }
      h.textContent = decodeEntities(rawTitle);
      fragment.appendChild(h);
      i += 1;
      continue;
    }

    // Markdown table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim().length > 0) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }

      const wrap = document.createElement('div');
      wrap.className = 'my-6 overflow-x-auto rounded-lg border border-[#f5f3f0]/14';
      const table = document.createElement('table');
      table.className = 'w-full text-left border-collapse text-xs sm:text-sm';

      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      headRow.className = 'border-b border-[#f5f3f0]/16 bg-[#f5f3f0]/[0.04]';
      headers.forEach((cell) => {
        const th = document.createElement('th');
        th.className = 'px-4 py-3 font-semibold text-[#f5f3f0] whitespace-nowrap';
        appendInline(th, cell, project);
        headRow.appendChild(th);
      });
      thead.appendChild(headRow);

      const tbody = document.createElement('tbody');
      rows.forEach((row) => {
        const tr = document.createElement('tr');
        tr.className = 'border-b border-[#f5f3f0]/10 last:border-b-0';
        headers.forEach((_, colIdx) => {
          const td = document.createElement('td');
          td.className = 'px-4 py-3 text-[#f5f3f0]/78 align-top tabular-nums';
          appendInline(td, row[colIdx] ?? '', project);
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });

      table.append(thead, tbody);
      wrap.appendChild(table);
      fragment.appendChild(wrap);
      continue;
    }

    // Blockquote (clean hairline box — zero thick left accent stripe)
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const bq = document.createElement('blockquote');
      bq.className =
        'my-6 px-5 py-4 rounded-lg border border-[#f5f3f0]/14 bg-[#f5f3f0]/[0.03] text-sm text-[#f5f3f0]/80 leading-relaxed';
      appendInline(bq, quoteLines.join(' '), project);
      fragment.appendChild(bq);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const ul = document.createElement('ul');
      ul.className = 'my-4 space-y-2 pl-5 list-disc marker:text-[#c8433b] text-sm sm:text-[15px] text-[#f5f3f0]/82 leading-relaxed';
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const li = document.createElement('li');
        appendInline(li, lines[i].trim().replace(/^[-*+]\s+/, ''), project);
        ul.appendChild(li);
        i += 1;
      }
      fragment.appendChild(ul);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const ol = document.createElement('ol');
      ol.className = 'my-4 space-y-2 pl-5 list-decimal marker:text-[#c8433b] marker:font-mono text-sm sm:text-[15px] text-[#f5f3f0]/82 leading-relaxed';
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const li = document.createElement('li');
        appendInline(li, lines[i].trim().replace(/^\d+\.\s+/, ''), project);
        ol.appendChild(li);
        i += 1;
      }
      fragment.appendChild(ol);
      continue;
    }

    // Paragraph (join contiguous non-structural lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        cur.startsWith('```') ||
        cur.startsWith('#') ||
        cur.startsWith('>') ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }

    const joined = paraLines.join(' ').trim();
    if (!joined) continue;

    // Standalone image paragraph
    if (/^!\[[^\]]*\]\([^)]+\)$/.test(joined)) {
      const imgWrap = document.createElement('div');
      appendInline(imgWrap, joined, project);
      if (imgWrap.childNodes.length > 0) {
        fragment.appendChild(imgWrap);
      }
      continue;
    }

    const p = document.createElement('p');
    p.className = 'my-4 text-sm sm:text-[15px] text-[#f5f3f0]/80 leading-[1.7] max-w-[70ch]';
    appendInline(p, joined, project);
    fragment.appendChild(p);
  }

  return { fragment, toc, specs, subtitle, logoUrl };
}
