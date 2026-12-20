import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';

const GITHUB_USER = 'aryandas079';
const REQUIRED_TOPIC = 'portfolio-featured';
const SAFE_REPO_RE = /^aryandas079\/[A-Za-z0-9._-]+$/;
const ALLOWED_IMG_RE = /^https:\/\/(?:repository-images\.githubusercontent\.com|opengraph\.githubassets\.com)\//;
const ogCache = new Map();
let metaMapCache = { data: null, at: 0 };

function extractOgImage(html) {
  const m1 = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html);
  const m2 = /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html);
  const raw = (m1 && m1[1]) || (m2 && m2[1]) || '';
  const decoded = raw.replace(/&amp;/g, '&').trim();
  return ALLOWED_IMG_RE.test(decoded) ? decoded : null;
}

function parseCompactCount(raw) {
  const clean = raw.replace(/,/g, '').trim().toLowerCase();
  if (!clean) return null;
  const suffix = clean.slice(-1);
  const numPart = suffix === 'k' || suffix === 'm' ? clean.slice(0, -1) : clean;
  const val = Number.parseFloat(numPart);
  if (!Number.isFinite(val)) return null;
  if (suffix === 'k') return Math.round(val * 1000);
  if (suffix === 'm') return Math.round(val * 1_000_000);
  return Math.round(val);
}

function extractWatchersCount(html) {
  const m = /<strong>\s*([\d,.]+[kKmM]?)\s*<\/strong>\s*watching/i.exec(html);
  return m ? parseCompactCount(m[1]) : null;
}

async function fetchRepoMeta(repo) {
  if (!SAFE_REPO_RE.test(repo)) return { url: null, watchers: null };
  const cached = ogCache.get(repo);
  if (cached && Date.now() - cached.at < 15 * 60_000) {
    return { url: cached.url, watchers: cached.watchers };
  }
  try {
    const ghRes = await fetch(`https://github.com/${repo}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(7000),
    });
    const html = await ghRes.text();
    const url = extractOgImage(html);
    const watchers = extractWatchersCount(html);
    if (url || watchers !== null) {
      ogCache.set(repo, { url, watchers, at: Date.now() });
    }
    return { url, watchers };
  } catch {
    return cached
      ? { url: cached.url, watchers: cached.watchers }
      : { url: null, watchers: null };
  }
}

function parseNextLink(linkHeader) {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="next"/i.exec(part);
    if (m) return m[1];
  }
  return null;
}

async function buildRepoMetaMap() {
  if (metaMapCache.data && Date.now() - metaMapCache.at < 10 * 60_000) {
    return metaMapCache.data;
  }
  const map = {};
  try {
    let nextUrl = `https://api.github.com/users/${GITHUB_USER}/repos?type=public&sort=updated&per_page=100`;
    const featuredNames = [];
    let pages = 0;
    while (nextUrl && pages < 10) {
      pages += 1;
      const res = await fetch(nextUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Mozilla/5.0',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) break;
      const list = await res.json();
      if (Array.isArray(list)) {
        for (const repo of list) {
          const topics = Array.isArray(repo.topics)
            ? repo.topics.map((t) => String(t).toLowerCase())
            : [];
          if (!repo.private && topics.includes(REQUIRED_TOPIC) && SAFE_REPO_RE.test(repo.full_name)) {
            featuredNames.push(repo.full_name);
          }
        }
      }
      nextUrl = parseNextLink(res.headers.get('link'));
    }

    await Promise.all(
      featuredNames.map(async (fullName) => {
        const meta = await fetchRepoMeta(fullName);
        if (meta.url || meta.watchers !== null) {
          map[fullName] = meta;
        }
      }),
    );
    if (Object.keys(map).length > 0) {
      metaMapCache = { data: map, at: Date.now() };
    }
  } catch {
    // Graceful empty fallback if GitHub is unreachable at build time
  }
  return map;
}

function toOgOnlyMap(metaMap) {
  const og = {};
  for (const [k, v] of Object.entries(metaMap)) {
    if (v && v.url) og[k] = v.url;
  }
  return og;
}

function githubOgPreviewPlugin() {
  const handler = async (req, res, next) => {
    const reqUrl = req.url || '';
    if (reqUrl === '/og-map.json' || reqUrl.startsWith('/og-map.json?')) {
      const metaMap = await buildRepoMetaMap();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.end(JSON.stringify(toOgOnlyMap(metaMap)));
      return;
    }
    if (reqUrl === '/repo-meta.json' || reqUrl.startsWith('/repo-meta.json?')) {
      const metaMap = await buildRepoMetaMap();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.end(JSON.stringify(metaMap));
      return;
    }
    if (!reqUrl.startsWith('/__og?')) return next();
    const parsed = new URL(reqUrl, 'http://localhost');
    const repo = parsed.searchParams.get('repo') || '';
    if (!SAFE_REPO_RE.test(repo)) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ url: null, watchers: null }));
      return;
    }

    const meta = await fetchRepoMeta(repo);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(meta));
  };

  return {
    name: 'github-og-preview-proxy',
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
    async generateBundle() {
      const metaMap = await buildRepoMetaMap();
      this.emitFile({
        type: 'asset',
        fileName: 'og-map.json',
        source: JSON.stringify(toOgOnlyMap(metaMap)),
      });
      this.emitFile({
        type: 'asset',
        fileName: 'repo-meta.json',
        source: JSON.stringify(metaMap),
      });
    },
  };
}

export default defineConfig({
  site: 'https://aryandas079.github.io',
  base: process.env.PAGES_BASE || '/',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  integrations: [mdx(), sitemap()],
  server: {
    host: '127.0.0.1',
    port: 3000,
  },
  vite: {
    plugins: [tailwindcss(), githubOgPreviewPlugin()],
  },
});
