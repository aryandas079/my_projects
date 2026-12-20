export interface GitHubProject {
  id: number;
  name: string;
  fullName: string;
  description: string;
  language: string;
  stars: number;
  watchers: number | null;
  forks: number;
  openIssues: number;
  license: string;
  defaultBranch: string;
  sizeKb: number;
  createdAt: string;
  pushedAt: string;
  url: string;
  homepage: string;
  topics: string[];
  updatedAt: string;
  order: number | null;
  socialImageUrl: string;
}

export interface GitHubRelease {
  tagName: string;
  name: string;
  body: string;
  publishedAt: string;
  htmlUrl: string;
}

export type SyncStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'empty'
  | 'rate-limited'
  | 'error';

export interface GitHubProjectsSnapshot {
  projects: GitHubProject[];
  status: SyncStatus;
  lastSyncedAt: number | null;
  rateLimitResetAt: number | null;
  errorMessage: string | null;
  fromCache: boolean;
  isRefreshing: boolean;
  addedIds: number[];
  removedIds: number[];
  updatedIds: number[];
}

interface RawGitHubRepo {
  id: number;
  name: string;
  full_name: string;
  description: string | null;
  language: string | null;
  stargazers_count: number;
  watchers_count?: number;
  subscribers_count?: number;
  forks_count?: number;
  open_issues_count?: number;
  license?: { spdx_id?: string | null; name?: string | null } | null;
  default_branch?: string;
  size?: number;
  created_at?: string;
  pushed_at?: string;
  html_url: string;
  homepage: string | null;
  topics?: string[];
  updated_at: string;
  private: boolean;
  archived?: boolean;
}

interface CachedPayload {
  version: number;
  projects: GitHubProject[];
  lastSyncedAt: number;
  etag: string | null;
  singlePageOnly: boolean;
  rateLimitResetAt: number | null;
}

const GITHUB_USER = 'aryandas079';
const REQUIRED_TOPIC = 'portfolio-featured';
const ORDER_TOPIC_RE = /^portfolio-(\d+)$/i;
const CACHE_KEY = 'aryandas_github_repos_v4';
const CACHE_VERSION = 4;
const FRESH_TTL_MS = 90_000; // 90s before next conditional check
const POLL_INTERVAL_MS = 120_000; // auto-sync every 2 min while tab is visible
const MAX_PAGES = 20; // supports up to 2,000 public repositories
const PER_PAGE = 100;

export function getProjectWebsiteUrl(project: Pick<GitHubProject, 'name'>): string {
  return `${import.meta.env.BASE_URL}project/?repo=${encodeURIComponent(project.name)}`;
}

export function getVisibleTopics(topics: string[]): string[] {
  return topics.filter((t) => {
    const clean = t.trim().toLowerCase();
    return clean.length > 0 && clean !== REQUIRED_TOPIC && !ORDER_TOPIC_RE.test(clean);
  });
}

function readCache(): CachedPayload | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedPayload>;
    if (
      parsed.version !== CACHE_VERSION ||
      !Array.isArray(parsed.projects) ||
      typeof parsed.lastSyncedAt !== 'number'
    ) {
      return null;
    }
    return {
      version: CACHE_VERSION,
      projects: parsed.projects,
      lastSyncedAt: parsed.lastSyncedAt,
      etag: typeof parsed.etag === 'string' ? parsed.etag : null,
      singlePageOnly: Boolean(parsed.singlePageOnly),
      rateLimitResetAt:
        typeof parsed.rateLimitResetAt === 'number' ? parsed.rateLimitResetAt : null,
    };
  } catch {
    return null;
  }
}

function writeCache(payload: CachedPayload): void {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy-mode errors gracefully
  }
}

const OG_CACHE_KEY = 'aryandas_og_images_v2';
const OG_TTL_MS = 12 * 60 * 60_000; // 12h for verified custom previews
const OG_FALLBACK_TTL_MS = 5 * 60_000; // re-check quickly if repo has no custom image yet
const CUSTOM_OG_RE = /^https:\/\/repository-images\.githubusercontent\.com\//;
const ALLOWED_OG_RE =
  /^https:\/\/(?:repository-images\.githubusercontent\.com|opengraph\.githubassets\.com)\//;
const SAFE_FULL_NAME_RE = /^aryandas079\/[A-Za-z0-9._-]+$/;

interface OgCacheEntry {
  url: string;
  updatedAt: string;
  fetchedAt: number;
}

let ogMemoryCache: Record<string, OgCacheEntry> | null = null;
const ogInFlight = new Map<string, Promise<string | null>>();
let ogMapPromise: Promise<Record<string, string>> | null = null;

function loadOgCache(): Record<string, OgCacheEntry> {
  if (ogMemoryCache) return ogMemoryCache;
  try {
    const raw = window.localStorage.getItem(OG_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, OgCacheEntry>) : {};
    ogMemoryCache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    ogMemoryCache = {};
  }
  return ogMemoryCache;
}

function saveOgCache(): void {
  if (!ogMemoryCache) return;
  try {
    window.localStorage.setItem(OG_CACHE_KEY, JSON.stringify(ogMemoryCache));
  } catch {
    // Ignore storage quota / privacy-mode errors
  }
}

function extractOgImageFromHtml(html: string): string | null {
  const m1 = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html);
  const m2 = /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html);
  const raw = m1?.[1] ?? m2?.[1] ?? '';
  const decoded = raw.replace(/&amp;/g, '&').trim();
  return ALLOWED_OG_RE.test(decoded) ? decoded : null;
}

interface RepoMetaEntry {
  url: string | null;
  watchers: number | null;
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

let repoMetaPromise: Promise<Record<string, RepoMetaEntry>> | null = null;

function fetchRepoMetaMap(): Promise<Record<string, RepoMetaEntry>> {
  if (repoMetaPromise) return repoMetaPromise;
  const task = (async () => {
    try {
      const res = await fetchWithTimeout(import.meta.env.BASE_URL + 'repo-meta.json', 5000);
      if (!res.ok) return {};
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return {};
      const raw = (await res.json()) as Record<string, { url?: unknown; watchers?: unknown }>;
      const clean: Record<string, RepoMetaEntry> = {};
      if (raw && typeof raw === 'object') {
        for (const [key, entry] of Object.entries(raw)) {
          if (!SAFE_FULL_NAME_RE.test(key) || !entry || typeof entry !== 'object') continue;
          const url = typeof entry.url === 'string' && ALLOWED_OG_RE.test(entry.url) ? entry.url : null;
          const watchers =
            typeof entry.watchers === 'number' && Number.isFinite(entry.watchers)
              ? entry.watchers
              : null;
          clean[key] = { url, watchers };
        }
      }
      return clean;
    } catch {
      return {};
    }
  })();
  repoMetaPromise = task.then((result) => {
    if (Object.keys(result).length === 0) repoMetaPromise = null;
    return result;
  });
  return repoMetaPromise;
}

function fetchOgMap(): Promise<Record<string, string>> {
  if (ogMapPromise) return ogMapPromise;
  const task = (async () => {
    const meta = await fetchRepoMetaMap();
    if (Object.keys(meta).length > 0) {
      const mapped: Record<string, string> = {};
      for (const [k, v] of Object.entries(meta)) {
        if (v.url) mapped[k] = v.url;
      }
      if (Object.keys(mapped).length > 0) return mapped;
    }
    try {
      const res = await fetchWithTimeout(import.meta.env.BASE_URL + 'og-map.json', 5000);
      if (!res.ok) return {};
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return {};
      const raw = (await res.json()) as Record<string, unknown>;
      const clean: Record<string, string> = {};
      if (raw && typeof raw === 'object') {
        for (const [key, value] of Object.entries(raw)) {
          if (SAFE_FULL_NAME_RE.test(key) && typeof value === 'string' && ALLOWED_OG_RE.test(value)) {
            clean[key] = value;
          }
        }
      }
      return clean;
    } catch {
      return {};
    }
  })();
  ogMapPromise = task.then((result) => {
    if (Object.keys(result).length === 0) ogMapPromise = null;
    return result;
  });
  return ogMapPromise;
}

export function buildSocialImageUrl(fullName: string, updatedAt: string): string {
  const epoch = Date.parse(updatedAt);
  const token = Number.isFinite(epoch) ? epoch.toString(36) : '1';
  return `https://opengraph.githubassets.com/${encodeURIComponent(token)}/${fullName}`;
}

/** Returns an already-verified custom social preview URL without flashing GitHub's default card */
export function getSocialImageUrl(project: GitHubProject): string {
  const cached = loadOgCache()[project.fullName];
  if (cached?.url && CUSTOM_OG_RE.test(cached.url)) {
    return cached.url;
  }
  return '';
}

/**
 * Dynamically resolves the real GitHub <meta property="og:image"> URL so custom
 * uploaded Social preview images (repository-images.githubusercontent.com) appear
 * reliably across dev, preview, and GitHub Pages.
 */
export function resolveSocialImageUrl(project: GitHubProject): Promise<string | null> {
  if (!SAFE_FULL_NAME_RE.test(project.fullName)) {
    return Promise.resolve(null);
  }

  const cache = loadOgCache();
  const existing = cache[project.fullName];
  const isCustom = Boolean(existing?.url && CUSTOM_OG_RE.test(existing.url));
  const ttl = isCustom ? OG_TTL_MS : OG_FALLBACK_TTL_MS;
  const fresh =
    existing &&
    existing.updatedAt === project.updatedAt &&
    Date.now() - existing.fetchedAt < ttl &&
    ALLOWED_OG_RE.test(existing.url);
  if (fresh && isCustom) {
    return Promise.resolve(existing.url);
  }

  const pending = ogInFlight.get(project.fullName);
  if (pending) return pending;

  const task = (async (): Promise<string | null> => {
    let resolved: string | null = null;

    // 1. Dynamic build/server manifest (/og-map.json) — instant on static builds & shared URLs
    const map = await fetchOgMap();
    const mappedUrl = map[project.fullName];
    if (mappedUrl && CUSTOM_OG_RE.test(mappedUrl)) {
      resolved = mappedUrl;
    }

    // 2. Same-origin live proxy (/__og) for dev/preview and newly updated previews
    if (!resolved && import.meta.env.DEV) {
      try {
        const proxyRes = await fetchWithTimeout(
          `/__og?repo=${encodeURIComponent(project.fullName)}`,
          5500,
        );
        if (proxyRes.ok && (proxyRes.headers.get('content-type') || '').includes('application/json')) {
          const data = (await proxyRes.json()) as { url?: unknown };
          if (typeof data.url === 'string' && ALLOWED_OG_RE.test(data.url)) {
            resolved = data.url;
          }
        }
      } catch {
        // Static hosting without middleware continues below
      }
    }

    // 3. Use non-custom manifest entry if GitHub itself reported no custom upload
    if (!resolved && mappedUrl && ALLOWED_OG_RE.test(mappedUrl)) {
      resolved = mappedUrl;
    }

    // 4. Public CORS proxy fallback for brand-new repos added after static build
    if (!resolved) {
      try {
        const corsRes = await fetchWithTimeout(
          `https://api.allorigins.win/raw?url=${encodeURIComponent(`https://github.com/${project.fullName}`)}`,
          3500,
        );
        if (corsRes.ok) {
          const html = await corsRes.text();
          resolved = extractOgImageFromHtml(html);
        }
      } catch {
        // Leave existing cached URL or final fallback intact
      }
    }

    // Never overwrite a verified custom preview with GitHub's default opengraph card
    if (resolved) {
      const shouldStore = CUSTOM_OG_RE.test(resolved) || !isCustom;
      if (shouldStore) {
        cache[project.fullName] = {
          url: resolved,
          updatedAt: project.updatedAt,
          fetchedAt: Date.now(),
        };
        saveOgCache();
        return resolved;
      }
    }

    if (existing?.url && ALLOWED_OG_RE.test(existing.url)) {
      return existing.url;
    }
    return project.socialImageUrl || buildSocialImageUrl(project.fullName, project.updatedAt);
  })().finally(() => {
    ogInFlight.delete(project.fullName);
  });

  ogInFlight.set(project.fullName, task);
  return task;
}

function extractOrder(topics: string[]): number | null {
  let best: number | null = null;
  for (const topic of topics) {
    const match = ORDER_TOPIC_RE.exec(topic.trim());
    if (!match) continue;
    const num = Number.parseInt(match[1], 10);
    if (Number.isFinite(num) && num >= 0) {
      if (best === null || num < best) {
        best = num;
      }
    }
  }
  return best;
}

function mapRawRepo(repo: RawGitHubRepo): GitHubProject {
  const topics = Array.isArray(repo.topics)
    ? repo.topics.map((t) => t.toLowerCase())
    : [];
  const homepage =
    typeof repo.homepage === 'string' && repo.homepage.trim().length > 0
      ? /^https?:\/\//i.test(repo.homepage.trim())
        ? repo.homepage.trim()
        : `https://${repo.homepage.trim()}`
      : '';
  const rawSpdx = repo.license?.spdx_id?.trim() ?? '';
  const license = rawSpdx && rawSpdx !== 'NOASSERTION' ? rawSpdx : (repo.license?.name?.trim() ?? '');
  const stars = Number.isFinite(repo.stargazers_count) ? repo.stargazers_count : 0;
  // IMPORTANT: GitHub /users/:user/repos returns `watchers_count` equal to `stargazers_count` (legacy bug/alias).
  // Real watchers come ONLY from `subscribers_count` on /repos/:owner/:repo or HTML watching count.
  const watchersRaw =
    typeof repo.subscribers_count === 'number' && Number.isFinite(repo.subscribers_count)
      ? repo.subscribers_count
      : null;

  return {
    id: repo.id,
    name: repo.name,
    fullName: repo.full_name,
    description: repo.description?.trim() ?? '',
    language: repo.language?.trim() ?? '',
    stars,
    watchers: watchersRaw,
    forks: typeof repo.forks_count === 'number' && Number.isFinite(repo.forks_count) ? repo.forks_count : 0,
    openIssues:
      typeof repo.open_issues_count === 'number' && Number.isFinite(repo.open_issues_count)
        ? repo.open_issues_count
        : 0,
    license,
    defaultBranch: repo.default_branch?.trim() || 'main',
    sizeKb: typeof repo.size === 'number' && Number.isFinite(repo.size) ? repo.size : 0,
    createdAt: repo.created_at ?? '',
    pushedAt: repo.pushed_at ?? repo.updated_at,
    url: repo.html_url,
    homepage,
    topics,
    updatedAt: repo.updated_at,
    order: extractOrder(topics),
    socialImageUrl: buildSocialImageUrl(repo.full_name, repo.updated_at),
  };
}

function normalizeAndSort(repos: RawGitHubRepo[]): GitHubProject[] {
  const featured: GitHubProject[] = [];

  for (const repo of repos) {
    if (repo.private) continue;
    const topics = Array.isArray(repo.topics)
      ? repo.topics.map((t) => t.toLowerCase())
      : [];
    if (!topics.includes(REQUIRED_TOPIC)) continue;
    featured.push(mapRawRepo(repo));
  }

  featured.sort((a, b) => {
    if (a.order !== null && b.order !== null) {
      if (a.order !== b.order) return a.order - b.order;
    } else if (a.order !== null) {
      return -1;
    } else if (b.order !== null) {
      return 1;
    }
    if (b.stars !== a.stars) return b.stars - a.stars;
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  });

  return featured;
}

const REPO_DETAIL_CACHE_PREFIX = 'aryandas_repo_detail_v1_';
const DETAIL_TTL_MS = 10 * 60_000;

interface CachedValue<T> {
  value: T;
  fetchedAt: number;
  stamp: string;
}

function readDetailCache<T>(key: string, stamp: string): T | null {
  try {
    const raw = window.localStorage.getItem(REPO_DETAIL_CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedValue<T>>;
    if (
      typeof parsed.fetchedAt !== 'number' ||
      Date.now() - parsed.fetchedAt > DETAIL_TTL_MS ||
      parsed.stamp !== stamp
    ) {
      return null;
    }
    return (parsed.value as T) ?? null;
  } catch {
    return null;
  }
}

function writeDetailCache<T>(key: string, stamp: string, value: T): void {
  try {
    const payload: CachedValue<T> = { value, fetchedAt: Date.now(), stamp };
    window.localStorage.setItem(REPO_DETAIL_CACHE_PREFIX + key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export async function fetchRepoDetails(repoName: string): Promise<GitHubProject | null> {
  const safeName = repoName.trim();
  if (!/^[A-Za-z0-9._-]+$/.test(safeName)) return null;
  const fullName = `${GITHUB_USER}/${safeName}`;
  try {
    const res = await fetch(`https://api.github.com/repos/${fullName}`, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
    });
    if (res.ok) {
      const raw = (await res.json()) as RawGitHubRepo;
      if (!raw.private) {
        const mapped = mapRawRepo(raw);
        writeDetailCache(`repo:${safeName}`, mapped.updatedAt, mapped);
        return mapped;
      }
    }
  } catch {
    // Fallback to cached list entry below
  }
  const listCached = readCache()?.projects.find(
    (p) => p.name.toLowerCase() === safeName.toLowerCase(),
  );
  return listCached ?? null;
}

export async function fetchRepoReadme(project: GitHubProject): Promise<string | null> {
  const stamp = project.pushedAt || project.updatedAt;
  const cached = readDetailCache<string>(`readme:${project.name}`, stamp);
  if (cached !== null) return cached;

  try {
    const res = await fetch(`https://api.github.com/repos/${project.fullName}/readme`, {
      headers: { Accept: 'application/vnd.github.raw+json' },
    });
    if (res.ok) {
      const text = await res.text();
      writeDetailCache(`readme:${project.name}`, stamp, text);
      return text;
    }
  } catch {
    // Fallback to raw.githubusercontent.com directly (does not count against API rate limit)
  }

  for (const branch of [project.defaultBranch || 'main', 'master']) {
    for (const file of ['README.md', 'readme.md', 'README.MD']) {
      try {
        const rawRes = await fetch(
          `https://raw.githubusercontent.com/${project.fullName}/${encodeURIComponent(branch)}/${file}`,
        );
        if (rawRes.ok) {
          const text = await rawRes.text();
          writeDetailCache(`readme:${project.name}`, stamp, text);
          return text;
        }
      } catch {
        // Try next candidate
      }
    }
  }
  return null;
}

export async function fetchRepoLanguages(project: GitHubProject): Promise<Record<string, number>> {
  const stamp = project.pushedAt || project.updatedAt;
  const cached = readDetailCache<Record<string, number>>(`langs:${project.name}`, stamp);
  if (cached) return cached;
  try {
    const res = await fetch(`https://api.github.com/repos/${project.fullName}/languages`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.ok) {
      const data = (await res.json()) as Record<string, number>;
      if (data && typeof data === 'object') {
        writeDetailCache(`langs:${project.name}`, stamp, data);
        return data;
      }
    }
  } catch {
    // Optional enrichment
  }
  return {};
}

export async function fetchRepoLatestRelease(project: GitHubProject): Promise<GitHubRelease | null> {
  const stamp = project.pushedAt || project.updatedAt;
  const cached = readDetailCache<GitHubRelease | null>(`rel:${project.name}`, stamp);
  if (cached !== null) return cached;
  try {
    const res = await fetch(`https://api.github.com/repos/${project.fullName}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.ok) {
      const raw = (await res.json()) as {
        tag_name?: string;
        name?: string;
        body?: string;
        published_at?: string;
        html_url?: string;
      };
      if (raw.tag_name && raw.html_url) {
        const rel: GitHubRelease = {
          tagName: raw.tag_name,
          name: raw.name?.trim() || raw.tag_name,
          body: raw.body?.trim() || '',
          publishedAt: raw.published_at || '',
          htmlUrl: raw.html_url,
        };
        writeDetailCache(`rel:${project.name}`, stamp, rel);
        return rel;
      }
    }
  } catch {
    // Repo may have no releases
  }
  return null;
}

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const parts = linkHeader.split(',');
  for (const part of parts) {
    const match = /<([^>]+)>\s*;\s*rel="next"/i.exec(part);
    if (match) return match[1];
  }
  return null;
}

function parseResetTimestamp(res: Response): number | null {
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number.parseInt(retryAfter, 10);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Date.now() + seconds * 1000;
    }
  }
  const reset = res.headers.get('x-ratelimit-reset');
  if (reset) {
    const epochSec = Number.parseInt(reset, 10);
    if (Number.isFinite(epochSec) && epochSec > 0) {
      return epochSec * 1000;
    }
  }
  return Date.now() + 60_000;
}

function diffProjects(prev: GitHubProject[], next: GitHubProject[]) {
  const prevMap = new Map(prev.map((p) => [p.id, p]));
  const nextMap = new Map(next.map((p) => [p.id, p]));
  const addedIds: number[] = [];
  const removedIds: number[] = [];
  const updatedIds: number[] = [];

  for (const p of next) {
    const old = prevMap.get(p.id);
    if (!old) {
      addedIds.push(p.id);
    } else if (
      old.name !== p.name ||
      old.description !== p.description ||
      old.language !== p.language ||
      old.stars !== p.stars ||
      old.watchers !== p.watchers ||
      old.forks !== p.forks ||
      old.openIssues !== p.openIssues ||
      old.homepage !== p.homepage ||
      old.updatedAt !== p.updatedAt ||
      old.order !== p.order
    ) {
      updatedIds.push(p.id);
    }
  }

  for (const old of prev) {
    if (!nextMap.has(old.id)) {
      removedIds.push(old.id);
    }
  }

  return { addedIds, removedIds, updatedIds };
}

export interface GitHubProjectsWatcher {
  refresh: (force?: boolean) => Promise<void>;
  dispose: () => void;
}

export function createGitHubProjectsWatcher(
  onUpdate: (snapshot: GitHubProjectsSnapshot) => void,
): GitHubProjectsWatcher {
  let disposed = false;
  let inFlight = false;
  let pollTimer = 0;

  const cached = readCache();
  const isCachedRateLimited = Boolean(
    cached && cached.projects.length === 0 && cached.rateLimitResetAt && Date.now() < cached.rateLimitResetAt,
  );
  let state: GitHubProjectsSnapshot = {
    projects: cached?.projects ?? [],
    status: cached
      ? cached.projects.length > 0
        ? 'ready'
        : isCachedRateLimited
          ? 'rate-limited'
          : 'empty'
      : 'loading',
    lastSyncedAt: cached?.lastSyncedAt ?? null,
    rateLimitResetAt: cached?.rateLimitResetAt ?? null,
    errorMessage: null,
    fromCache: Boolean(cached),
    isRefreshing: false,
    addedIds: [],
    removedIds: [],
    updatedIds: [],
  };
  let currentEtag: string | null = cached?.singlePageOnly ? cached.etag : null;
  let singlePageOnly = cached?.singlePageOnly ?? false;

  const emit = (patch: Partial<GitHubProjectsSnapshot>) => {
    if (disposed) return;
    state = { ...state, ...patch };
    onUpdate(state);
  };

  // Preserve already-resolved true watcher counts across /users/:user/repos list refreshes
  const preserveKnownWatchers = (projects: GitHubProject[]): GitHubProject[] => {
    const existingById = new Map(state.projects.map((p) => [p.id, p.watchers]));
    return projects.map((p) => {
      if (p.watchers !== null) return p;
      const fromCache = readDetailCache<GitHubProject>(`repo:${p.name}`, p.updatedAt)?.watchers ?? null;
      const fromState = existingById.get(p.id) ?? null;
      const known = fromCache ?? fromState;
      return known !== null ? { ...p, watchers: known } : p;
    });
  };

  let enrichingWatchers = false;
  const enrichWatchers = async (projects: GitHubProject[]): Promise<void> => {
    if (disposed || enrichingWatchers || projects.length === 0) return;
    enrichingWatchers = true;
    try {
      const updates = new Map<number, number>();
      const metaMap = await fetchRepoMetaMap();

      for (const p of projects) {
        const meta = metaMap[p.fullName];
        if (meta && meta.watchers !== null && meta.watchers !== p.watchers) {
          updates.set(p.id, meta.watchers);
        } else if (p.watchers === null) {
          const detailCached = readDetailCache<GitHubProject>(`repo:${p.name}`, p.updatedAt);
          if (detailCached && detailCached.watchers !== null) {
            updates.set(p.id, detailCached.watchers);
          }
        }
      }

      const missing = projects.filter((p) => p.watchers === null && !updates.has(p.id));
      for (const p of missing) {
        if (disposed) break;
        let resolvedWatchers: number | null = null;
        if (import.meta.env.DEV) try {
          const proxyRes = await fetchWithTimeout(
            `/__og?repo=${encodeURIComponent(p.fullName)}`,
            4500,
          );
          if (proxyRes.ok && (proxyRes.headers.get('content-type') || '').includes('application/json')) {
            const data = (await proxyRes.json()) as { watchers?: unknown };
            if (typeof data.watchers === 'number' && Number.isFinite(data.watchers)) {
              resolvedWatchers = data.watchers;
            }
          }
        } catch {
          // Pure static fallback uses GitHub repo endpoint below
        }

        if (resolvedWatchers === null) {
          const detail = await fetchRepoDetails(p.name);
          if (detail && detail.watchers !== null) {
            resolvedWatchers = detail.watchers;
          }
        }

        if (resolvedWatchers !== null) {
          updates.set(p.id, resolvedWatchers);
        }
      }

      if (disposed || updates.size === 0) return;

      const updatedIds: number[] = [];
      const nextProjects = state.projects.map((p) => {
        const w = updates.get(p.id);
        if (w !== undefined && w !== p.watchers) {
          updatedIds.push(p.id);
          return { ...p, watchers: w };
        }
        return p;
      });

      if (updatedIds.length === 0) return;

      writeCache({
        version: CACHE_VERSION,
        projects: nextProjects,
        lastSyncedAt: state.lastSyncedAt ?? Date.now(),
        etag: singlePageOnly ? currentEtag : null,
        singlePageOnly,
        rateLimitResetAt: state.rateLimitResetAt,
      });

      emit({
        projects: nextProjects,
        updatedIds,
      });
    } finally {
      enrichingWatchers = false;
    }
  };

  // Deliver cached state immediately for zero-flicker stale-while-revalidate
  onUpdate(state);

  const fetchAllPages = async (allowEtag: boolean): Promise<void> => {
    if (inFlight || disposed) return;

    const now = Date.now();
    if (state.rateLimitResetAt && now < state.rateLimitResetAt && !allowEtag) {
      return;
    }
    if (
      !allowEtag &&
      state.lastSyncedAt &&
      now - state.lastSyncedAt < FRESH_TTL_MS &&
      state.status !== 'loading'
    ) {
      return;
    }

    inFlight = true;
    emit({
      isRefreshing: true,
      errorMessage: null,
      addedIds: [],
      removedIds: [],
      updatedIds: [],
    });

    try {
      const collected: RawGitHubRepo[] = [];
      let nextUrl: string | null = `https://api.github.com/users/${GITHUB_USER}/repos?type=public&sort=updated&per_page=${PER_PAGE}`;
      let page = 0;
      let page1Etag: string | null = null;

      while (nextUrl && page < MAX_PAGES && !disposed) {
        page += 1;
        const headers: Record<string, string> = {
          Accept: 'application/vnd.github+json',
        };
        if (page === 1 && currentEtag && singlePageOnly && allowEtag) {
          headers['If-None-Match'] = currentEtag;
        }

        const res = await fetch(nextUrl, { headers, cache: 'no-store' });

        if (res.status === 304 && page === 1) {
          const syncedAt = Date.now();
          writeCache({
            version: CACHE_VERSION,
            projects: state.projects,
            lastSyncedAt: syncedAt,
            etag: currentEtag,
            singlePageOnly,
            rateLimitResetAt: null,
          });
          emit({
            status: state.projects.length > 0 ? 'ready' : 'empty',
            lastSyncedAt: syncedAt,
            rateLimitResetAt: null,
            fromCache: false,
            isRefreshing: false,
            errorMessage: null,
          });
          void enrichWatchers(state.projects);
          return;
        }

        const remaining = res.headers.get('x-ratelimit-remaining');
        if (res.status === 429 || (res.status === 403 && remaining === '0')) {
          const resetAt = parseResetTimestamp(res);
          writeCache({
            version: CACHE_VERSION,
            projects: state.projects,
            lastSyncedAt: state.lastSyncedAt ?? 0,
            etag: singlePageOnly ? currentEtag : null,
            singlePageOnly,
            rateLimitResetAt: resetAt,
          });
          emit({
            status: state.projects.length > 0 ? 'ready' : 'rate-limited',
            rateLimitResetAt: resetAt,
            isRefreshing: false,
            errorMessage: 'GitHub API rate limit reached. Showing cached stars until reset.',
          });
          return;
        }

        if (!res.ok) {
          throw new Error(`GitHub returned ${res.status}`);
        }

        if (page === 1) {
          page1Etag = res.headers.get('etag');
        }

        const chunk = (await res.json()) as RawGitHubRepo[];
        if (Array.isArray(chunk)) {
          collected.push(...chunk);
        }
        nextUrl = parseNextLink(res.headers.get('link'));
      }

      if (disposed) return;

      const nextProjects = preserveKnownWatchers(normalizeAndSort(collected));
      const diffs = diffProjects(state.projects, nextProjects);
      const syncedAt = Date.now();
      // Only trust page-1 ETag when the entire public listing fits on 1 page so
      // additions on later pages are never masked by a 304 Not Modified.
      singlePageOnly = page === 1;
      currentEtag = singlePageOnly ? page1Etag : null;

      writeCache({
        version: CACHE_VERSION,
        projects: nextProjects,
        lastSyncedAt: syncedAt,
        etag: currentEtag,
        singlePageOnly,
        rateLimitResetAt: null,
      });

      emit({
        projects: nextProjects,
        status: nextProjects.length > 0 ? 'ready' : 'empty',
        lastSyncedAt: syncedAt,
        rateLimitResetAt: null,
        fromCache: false,
        isRefreshing: false,
        errorMessage: null,
        ...diffs,
      });
      void enrichWatchers(nextProjects);
    } catch {
      if (disposed) return;
      emit({
        status: state.projects.length > 0 ? 'ready' : 'error',
        isRefreshing: false,
        errorMessage:
          state.projects.length > 0
            ? 'Could not reach GitHub right now. Showing last synced stars.'
            : 'Could not reach GitHub right now. Please try again.',
      });
    } finally {
      inFlight = false;
    }
  };

  const refresh = async (force = false) => {
    if (force) {
      await fetchAllPages(false);
    } else {
      await fetchAllPages(true);
    }
  };

  // Trigger initial sync (always checks if cache is stale or missing)
  const shouldImmediateFetch =
    !cached ||
    Date.now() - cached.lastSyncedAt >= FRESH_TTL_MS ||
    cached.projects.length === 0;
  if (shouldImmediateFetch) {
    void fetchAllPages(Boolean(cached?.singlePageOnly && cached?.etag));
  } else if (cached.projects.some((p) => p.watchers === null)) {
    void enrichWatchers(cached.projects);
  }

  // Periodic background synchronization while tab is visible
  pollTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      void fetchAllPages(true);
    }
  }, POLL_INTERVAL_MS);

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      const stale =
        !state.lastSyncedAt || Date.now() - state.lastSyncedAt >= FRESH_TTL_MS;
      if (stale) {
        void fetchAllPages(true);
      }
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  return {
    refresh,
    dispose: () => {
      disposed = true;
      window.clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    },
  };
}

let sharedWatcher: GitHubProjectsWatcher | null = null;
let sharedSnapshot: GitHubProjectsSnapshot | null = null;
const sharedListeners = new Set<(snapshot: GitHubProjectsSnapshot) => void>();

export function subscribeGitHubProjects(
  listener: (snapshot: GitHubProjectsSnapshot) => void,
): { unsubscribe: () => void; refresh: (force?: boolean) => Promise<void> } {
  sharedListeners.add(listener);
  if (!sharedWatcher) {
    sharedWatcher = createGitHubProjectsWatcher((snap) => {
      sharedSnapshot = snap;
      sharedListeners.forEach((cb) => cb(snap));
    });
  } else if (sharedSnapshot) {
    listener(sharedSnapshot);
  }

  return {
    refresh: (force = false) =>
      sharedWatcher ? sharedWatcher.refresh(force) : Promise.resolve(),
    unsubscribe: () => {
      sharedListeners.delete(listener);
      if (sharedListeners.size === 0 && sharedWatcher) {
        sharedWatcher.dispose();
        sharedWatcher = null;
        sharedSnapshot = null;
      }
    },
  };
}
