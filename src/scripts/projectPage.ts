import {
  fetchRepoDetails,
  fetchRepoLanguages,
  fetchRepoLatestRelease,
  fetchRepoReadme,
  getProjectWebsiteUrl,
  getSocialImageUrl,
  getVisibleTopics,
  resolveSocialImageUrl,
  subscribeGitHubProjects,
  type GitHubProject,
} from './githubProjects';
import { renderReadmeSafely } from './readmeRenderer';

const SVG_NS = 'http://www.w3.org/2000/svg';

function formatDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '—';
  return new Date(parsed).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatSize(kb: number): string {
  if (!Number.isFinite(kb) || kb <= 0) return '—';
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${kb.toLocaleString()} KB`;
}

function makeIcon(pathD: string): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'w-3.5 h-3.5 text-[#c8433b] shrink-0');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', pathD);
  svg.appendChild(p);
  return svg;
}

function renderStatsStrip(container: HTMLElement, project: GitHubProject): void {
  container.replaceChildren();
  const metrics: Array<{ label: string; value: string; icon: string }> = [
    {
      label: 'Stars',
      value: project.stars.toLocaleString(),
      icon: 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z',
    },
    {
      label: 'Watchers',
      value: project.watchers !== null ? project.watchers.toLocaleString() : '—',
      icon: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    },
    {
      label: 'Forks',
      value: project.forks.toLocaleString(),
      icon: 'M6 3v12m12-6a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm12-12a9 9 0 0 1-9 9',
    },
    {
      label: 'Open issues',
      value: project.openIssues.toLocaleString(),
      icon: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zm0-14v4m0 4h.01',
    },
    {
      label: 'Size',
      value: formatSize(project.sizeKb),
      icon: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z',
    },
    {
      label: 'Updated',
      value: formatDate(project.pushedAt || project.updatedAt),
      icon: 'M12 6v6l4 2M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
    },
  ];

  metrics.forEach((m) => {
    const cell = document.createElement('div');
    cell.className = 'py-5 px-4 first:pl-0 last:pr-0 flex flex-col gap-1.5';

    const labelRow = document.createElement('div');
    labelRow.className = 'flex items-center gap-1.5 text-xs text-[#f5f3f0]/58';
    const labelText = document.createElement('span');
    labelText.textContent = m.label;
    labelRow.append(makeIcon(m.icon), labelText);

    const val = document.createElement('p');
    val.className = 'text-xl sm:text-2xl font-bold font-mono tracking-[-0.02em] text-[#f5f3f0] tabular-nums';
    val.textContent = m.value;

    cell.append(labelRow, val);
    container.appendChild(cell);
  });
}

function renderLanguages(langs: Record<string, number>): void {
  const section = document.getElementById('languages');
  const navLink = document.getElementById('nav-languages');
  const bar = document.getElementById('languages-bar');
  const legend = document.getElementById('languages-legend');
  const summary = document.getElementById('languages-summary');
  if (!section || !bar || !legend || !summary) return;

  const entries = Object.entries(langs).filter(([, bytes]) => bytes > 0);
  const total = entries.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (entries.length === 0 || total <= 0) return;

  entries.sort((a, b) => b[1] - a[1]);

  // Strictly 3-color tonal scale using #c8433b & #f5f3f0 opacity steps
  const segmentClasses = [
    'bg-[#c8433b]',
    'bg-[#f5f3f0]/88',
    'bg-[#f5f3f0]/58',
    'bg-[#c8433b]/55',
    'bg-[#f5f3f0]/32',
    'bg-[#f5f3f0]/18',
  ];

  bar.replaceChildren();
  legend.replaceChildren();

  entries.slice(0, 6).forEach(([lang, bytes], idx) => {
    const pct = (bytes / total) * 100;
    const tone = segmentClasses[idx % segmentClasses.length];

    const seg = document.createElement('div');
    seg.className = `${tone} h-full`;
    seg.style.width = `${pct.toFixed(2)}%`;
    seg.title = `${lang}: ${pct.toFixed(1)}%`;
    bar.appendChild(seg);

    const item = document.createElement('span');
    item.className = 'inline-flex items-center gap-2';
    const swatch = document.createElement('span');
    swatch.className = `w-2.5 h-2.5 rounded-xs ${tone} shrink-0`;
    const txt = document.createElement('span');
    txt.textContent = `${lang} ${pct.toFixed(1)}%`;
    item.append(swatch, txt);
    legend.appendChild(item);
  });

  summary.textContent = `${entries.length} ${entries.length === 1 ? 'language' : 'languages'}`;
  section.classList.remove('hidden');
  navLink?.classList.remove('hidden');
}

function renderMoreProjects(currentName: string, projects: GitHubProject[]): void {
  const grid = document.getElementById('more-projects-grid');
  if (!grid) return;
  const others = projects.filter((p) => p.name.toLowerCase() !== currentName.toLowerCase()).slice(0, 6);
  if (others.length === 0) return;

  grid.replaceChildren();
  others.forEach((p) => {
    const a = document.createElement('a');
    a.href = getProjectWebsiteUrl(p);
    a.className =
      'group block rounded-lg border border-[#f5f3f0]/14 hover:border-[#f5f3f0]/40 bg-[#262529] p-5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#c8433b]';

    const title = document.createElement('h3');
    title.className = 'text-base font-bold tracking-[-0.015em] text-[#f5f3f0] group-hover:text-[#c8433b] transition-colors truncate';
    title.textContent = p.name;

    const meta = document.createElement('p');
    meta.className = 'mt-1.5 text-xs font-mono text-[#f5f3f0]/55 tabular-nums';
    const bits: string[] = [];
    if (p.language) bits.push(p.language);
    bits.push(`${p.stars.toLocaleString()} stars`);
    bits.push(`${p.forks.toLocaleString()} forks`);
    meta.textContent = bits.join(' · ');

    const desc = document.createElement('p');
    desc.className = 'mt-3 text-xs text-[#f5f3f0]/72 leading-relaxed line-clamp-2';
    desc.textContent = p.description || 'Public repository featured on aryandas079.';

    a.append(title, meta, desc);
    grid.appendChild(a);
  });
}

export function initProjectPage(): void {
  const loading = document.getElementById('project-loading');
  const errorBox = document.getElementById('project-error');
  const errorTitle = document.getElementById('project-error-title');
  const errorBody = document.getElementById('project-error-body');
  const content = document.getElementById('project-content');

  const params = new URLSearchParams(window.location.search);
  const repoParam = params.get('repo')?.trim() || '';

  const showError = (title: string, body: string) => {
    loading?.classList.add('hidden');
    content?.classList.add('hidden');
    if (errorTitle) errorTitle.textContent = title;
    if (errorBody) errorBody.textContent = body;
    errorBox?.classList.remove('hidden');
  };

  if (!repoParam) {
    showError('No project selected', 'Choose any project from the portfolio to open its dedicated page.');
    return;
  }

  // Subscribe to featured repos list to populate "More projects" seamlessly
  const sub = subscribeGitHubProjects((snap) => {
    if (snap.projects.length > 0) {
      renderMoreProjects(repoParam, snap.projects);
    }
  });
  window.addEventListener('pagehide', () => sub.unsubscribe(), { once: true });

  void (async () => {
    const project = await fetchRepoDetails(repoParam);
    if (!project) {
      showError('Project not found', `Could not load "${repoParam}" from github.com/aryandas079.`);
      return;
    }

    document.title = `${project.name} — aryandas`;

    const topGithub = document.getElementById('top-github-cta') as HTMLAnchorElement | null;
    const heroGithub = document.getElementById('hero-github-btn') as HTMLAnchorElement | null;
    const heroLive = document.getElementById('hero-live-btn') as HTMLAnchorElement | null;
    const heroKicker = document.getElementById('hero-kicker');
    const heroTitle = document.getElementById('hero-title');
    const heroDesc = document.getElementById('hero-desc');
    const heroFallbackTitle = document.getElementById('hero-preview-fallback-title');
    const heroPreviewImg = document.getElementById('hero-preview-img') as HTMLImageElement | null;
    const statsStrip = document.getElementById('stats-strip');
    const topicsLine = document.getElementById('topics-line');

    if (topGithub) topGithub.href = project.url;
    if (heroGithub) heroGithub.href = project.url;
    if (heroLive && project.homepage) {
      heroLive.href = project.homepage;
      heroLive.classList.remove('hidden');
    }

    const kickerBits: string[] = ['aryandas079'];
    if (project.language) kickerBits.push(project.language);
    if (project.license) kickerBits.push(project.license);
    if (project.defaultBranch) kickerBits.push(project.defaultBranch);
    if (heroKicker) heroKicker.textContent = kickerBits.join(' · ');

    if (heroTitle) heroTitle.textContent = project.name;
    if (heroDesc) {
      heroDesc.textContent =
        project.description || 'Open-source repository published under aryandas079.';
    }
    if (heroFallbackTitle) heroFallbackTitle.textContent = project.name;

    if (heroPreviewImg) {
      heroPreviewImg.alt = `${project.name} preview`;
      const fallbackCardSrc = project.socialImageUrl;
      heroPreviewImg.onload = () => {
        if (heroPreviewImg.naturalWidth > 0) {
          heroPreviewImg.style.opacity = '1';
        }
      };
      heroPreviewImg.onerror = () => {
        const current = heroPreviewImg.getAttribute('src') || '';
        if (fallbackCardSrc && current !== fallbackCardSrc) {
          heroPreviewImg.src = fallbackCardSrc;
          return;
        }
        heroPreviewImg.style.opacity = '0';
      };
      const initial = getSocialImageUrl(project);
      if (initial) {
        heroPreviewImg.src = initial;
        if (heroPreviewImg.complete && heroPreviewImg.naturalWidth > 0) {
          heroPreviewImg.style.opacity = '1';
        }
      }
      void resolveSocialImageUrl(project).then((realUrl) => {
        const candidate = realUrl || fallbackCardSrc;
        if (!candidate) return;
        if (heroPreviewImg.getAttribute('src') !== candidate) {
          const pre = new Image();
          pre.referrerPolicy = 'no-referrer';
          pre.onload = () => {
            heroPreviewImg.src = candidate;
            heroPreviewImg.style.opacity = '1';
          };
          pre.onerror = () => {
            if (fallbackCardSrc && candidate !== fallbackCardSrc) {
              heroPreviewImg.src = fallbackCardSrc;
            }
          };
          pre.src = candidate;
        } else if (heroPreviewImg.complete && heroPreviewImg.naturalWidth > 0) {
          heroPreviewImg.style.opacity = '1';
        }
      });
    }

    if (statsStrip) {
      renderStatsStrip(statsStrip, project);
    }

    const visibleTopics = getVisibleTopics(project.topics);
    if (topicsLine && visibleTopics.length > 0) {
      topicsLine.textContent = visibleTopics.join(' · ');
      topicsLine.classList.remove('hidden');
    }

    loading?.classList.add('hidden');
    content?.classList.remove('hidden');

    // Fetch README, languages & latest release concurrently
    const [readmeRaw, languages, release] = await Promise.all([
      fetchRepoReadme(project),
      fetchRepoLanguages(project),
      fetchRepoLatestRelease(project),
    ]);

    renderLanguages(languages);

    if (release) {
      const relSection = document.getElementById('release');
      const relNav = document.getElementById('nav-release');
      const relTitle = document.getElementById('release-title');
      const relDate = document.getElementById('release-date');
      const relLink = document.getElementById('release-link') as HTMLAnchorElement | null;
      const relBody = document.getElementById('release-body');
      if (relTitle) relTitle.textContent = release.name || release.tagName;
      if (relDate) {
        relDate.textContent = release.publishedAt
          ? `${release.tagName} · Published ${formatDate(release.publishedAt)}`
          : release.tagName;
      }
      if (relLink) relLink.href = release.htmlUrl;
      if (relBody) {
        const cleanedNotes = release.body.replace(/[#*_`>]/g, '').trim().slice(0, 600);
        relBody.textContent = cleanedNotes || 'See full release notes on GitHub.';
      }
      relSection?.classList.remove('hidden');
      relNav?.classList.remove('hidden');
    }

    if (readmeRaw) {
      const rendered = renderReadmeSafely(readmeRaw, project);

      const heroLogo = document.getElementById('hero-logo') as HTMLImageElement | null;
      if (heroLogo && rendered.logoUrl) {
        heroLogo.src = rendered.logoUrl;
        heroLogo.alt = `${project.name} logo`;
        heroLogo.onload = () => heroLogo.classList.remove('hidden');
        heroLogo.onerror = () => heroLogo.classList.add('hidden');
      }

      const heroSub = document.getElementById('hero-subtitle');
      if (heroSub && rendered.subtitle && rendered.subtitle.toLowerCase() !== project.description.toLowerCase()) {
        heroSub.textContent = rendered.subtitle;
        heroSub.classList.remove('hidden');
      }

      const specsBlock = document.getElementById('specs-block');
      if (specsBlock && rendered.specs.length > 0) {
        specsBlock.replaceChildren();
        rendered.specs.slice(0, 10).forEach((spec) => {
          const item = document.createElement(spec.href ? 'a' : 'span');
          if (spec.href && item instanceof HTMLAnchorElement) {
            item.href = spec.href;
            item.target = '_blank';
            item.rel = 'noopener noreferrer';
            item.className = 'inline-flex items-baseline gap-1.5 hover:opacity-100 transition-opacity';
          } else {
            item.className = 'inline-flex items-baseline gap-1.5';
          }
          const k = document.createElement('span');
          k.className = 'font-mono text-[#f5f3f0]/48';
          k.textContent = `${spec.label}:`;
          const v = document.createElement('span');
          v.className = 'font-medium text-[#f5f3f0]/86';
          v.textContent = spec.value;
          item.append(k, v);
          specsBlock.appendChild(item);
        });
        specsBlock.classList.remove('hidden');
      }

      const readmeSection = document.getElementById('readme');
      const readmeNav = document.getElementById('nav-readme');
      const heroReadmeBtn = document.getElementById('hero-readme-btn');
      const readmeBody = document.getElementById('readme-body');
      const tocWrap = document.getElementById('readme-toc-wrap');
      const tocNav = document.getElementById('readme-toc');

      if (readmeBody && rendered.fragment.childNodes.length > 0) {
        readmeBody.replaceChildren(rendered.fragment);
        readmeSection?.classList.remove('hidden');
        readmeNav?.classList.remove('hidden');
        heroReadmeBtn?.classList.remove('hidden');

        if (tocWrap && tocNav && rendered.toc.length >= 2) {
          tocNav.replaceChildren();
          rendered.toc.forEach((entry) => {
            const a = document.createElement('a');
            a.href = `#${entry.id}`;
            a.className =
              'block py-1 text-[#f5f3f0]/58 hover:text-[#f5f3f0] transition-colors truncate';
            a.textContent = entry.text;
            tocNav.appendChild(a);
          });
          tocWrap.classList.remove('hidden');
        } else if (readmeBody) {
          readmeBody.className = 'lg:col-span-12 max-w-4xl min-w-0';
        }
      }
    }
  })();
}
