import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  CaseIndexItem,
  CaseStatsMap,
  CatalogCaseItem,
  NormalizedTurtleSoupCase,
  SoupSessionState,
} from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface CaseStoreOptions {
  /** Base URL for static index & case JSONs (GitHub Pages / jsDelivr). */
  remoteBaseUrl?: string;
  /** Local directory for ETag cache and session persistence. */
  dataDir?: string;
  /** Local dist directory (for monorepo/offline use). */
  localDistDir?: string;
  /** Disable remote fetch (useful in unit tests / offline mode). */
  disableRemote?: boolean;
}

interface IndexPayload {
  version: number;
  generatedAt: string;
  count: number;
  cases: CaseIndexItem[];
}

interface BundledSnapshot {
  index: IndexPayload;
  stats: CaseStatsMap;
  fullCases: Record<string, NormalizedTurtleSoupCase>;
}

export class CaseStore {
  private readonly remoteBaseUrl: string;
  private readonly dataDir: string;
  private readonly localDistDir: string;
  private readonly disableRemote: boolean;

  private indexCache: IndexPayload | null = null;
  private statsCache: CaseStatsMap | null = null;
  private caseCache = new Map<string, NormalizedTurtleSoupCase>();
  private etags = new Map<string, string>();
  private sessions = new Map<string, SoupSessionState>();
  private lastRemoteSyncAt = 0;

  constructor(options?: CaseStoreOptions) {
    this.remoteBaseUrl = (
      options?.remoteBaseUrl ?? 'https://onefav.github.io/ZGCA-soup'
    ).replace(/\/$/, '');
    this.dataDir = options?.dataDir ?? path.join(os.homedir(), '.dsh', 'turtle-soup');
    this.localDistDir = options?.localDistDir ?? this.detectLocalDistDir();
    this.disableRemote = options?.disableRemote ?? false;

    this.loadLocalSnapshots();
    this.loadPersistedSessions();
  }

  private detectLocalDistDir(): string {
    const candidates = [
      path.resolve(__dirname, '..', '..', 'dist'),
      path.resolve(__dirname, '..', 'dist'),
      path.resolve(process.cwd(), 'dist'),
    ];
    for (const dir of candidates) {
      if (fs.existsSync(path.join(dir, 'index.json'))) {
        return dir;
      }
    }
    return candidates[0];
  }

  private loadLocalSnapshots(): void {
    // 1. Try bundled snapshot inside plugin/lib/cases-bundle.json
    const bundleCandidates = [
      path.resolve(__dirname, 'cases-bundle.json'),
      path.resolve(__dirname, '..', 'lib', 'cases-bundle.json'),
    ];
    for (const bp of bundleCandidates) {
      if (fs.existsSync(bp)) {
        try {
          const snap = JSON.parse(fs.readFileSync(bp, 'utf8')) as BundledSnapshot;
          this.indexCache = snap.index;
          this.statsCache = snap.stats;
          for (const [id, c] of Object.entries(snap.fullCases ?? {})) {
            this.caseCache.set(id, c);
          }
          break;
        } catch {
          // ignore malformed bundle
        }
      }
    }

    // 2. Overlay fresh local dist/ if present (monorepo dev)
    const distIndex = path.join(this.localDistDir, 'index.json');
    if (fs.existsSync(distIndex)) {
      try {
        this.indexCache = JSON.parse(fs.readFileSync(distIndex, 'utf8')) as IndexPayload;
      } catch {
        // ignore
      }
    }
    const distStats = path.join(this.localDistDir, 'stats.json');
    if (fs.existsSync(distStats)) {
      try {
        this.statsCache = JSON.parse(fs.readFileSync(distStats, 'utf8')) as CaseStatsMap;
      } catch {
        // ignore
      }
    }

    // 3. Overlay cached remote copy in dataDir
    const cachedIndex = path.join(this.dataDir, 'index.json');
    if (!this.indexCache && fs.existsSync(cachedIndex)) {
      try {
        this.indexCache = JSON.parse(fs.readFileSync(cachedIndex, 'utf8')) as IndexPayload;
      } catch {
        // ignore
      }
    }
  }

  private sessionsFilePath(): string {
    return path.join(this.dataDir, 'sessions.json');
  }

  private loadPersistedSessions(): void {
    const fp = this.sessionsFilePath();
    if (!fs.existsSync(fp)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(fp, 'utf8')) as Record<string, SoupSessionState>;
      for (const [id, state] of Object.entries(raw)) {
        this.sessions.set(id, state);
      }
    } catch {
      // ignore corrupted session file
    }
  }

  private persistSessions(): void {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const obj = Object.fromEntries(this.sessions.entries());
      fs.writeFileSync(this.sessionsFilePath(), JSON.stringify(obj, null, 2), 'utf8');
    } catch {
      // Non-fatal in read-only environments
    }
  }

  private async fetchJsonWithEtag<T>(url: string, cacheFileName?: string): Promise<T | null> {
    if (this.disableRemote) return null;
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'dsh-turtle-soup-plugin',
      };
      const prevEtag = this.etags.get(url);
      if (prevEtag) headers['If-None-Match'] = prevEtag;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(url, { headers, signal: controller.signal }).finally(() =>
        clearTimeout(timer),
      );

      if (res.status === 304) return null;
      if (!res.ok) return null;

      const etag = res.headers.get('etag');
      if (etag) this.etags.set(url, etag);
      const data = (await res.json()) as T;

      if (cacheFileName) {
        try {
          fs.mkdirSync(this.dataDir, { recursive: true });
          fs.writeFileSync(path.join(this.dataDir, cacheFileName), JSON.stringify(data), 'utf8');
        } catch {
          // ignore cache write failure
        }
      }
      return data;
    } catch {
      return null;
    }
  }

  async refreshRemoteIfStale(force = false): Promise<void> {
    if (this.disableRemote) return;
    const now = Date.now();
    if (!force && now - this.lastRemoteSyncAt < 60_000) return;
    this.lastRemoteSyncAt = now;

    const [remoteIndex, remoteStats] = await Promise.all([
      this.fetchJsonWithEtag<IndexPayload>(`${this.remoteBaseUrl}/index.json`, 'index.json'),
      this.fetchJsonWithEtag<CaseStatsMap>(`${this.remoteBaseUrl}/stats.json`, 'stats.json'),
    ]);

    if (remoteIndex && Array.isArray(remoteIndex.cases)) {
      this.indexCache = remoteIndex;
    }
    if (remoteStats && remoteStats.cases) {
      this.statsCache = remoteStats;
    }
  }

  async getCatalog(filters?: {
    size?: string;
    category?: string;
    unplayedOnly?: boolean;
    sort?: 'hot' | 'brainburn' | 'newest' | 'default';
    refresh?: boolean;
  }): Promise<{
    cases: CatalogCaseItem[];
    statsUpdatedAt?: string;
    localSummary: { solved: number; playing: number; total: number };
  }> {
    await this.refreshRemoteIfStale(Boolean(filters?.refresh));
    const items = this.indexCache?.cases ?? [];
    const statsCases = this.statsCache?.cases ?? {};

    let enriched: CatalogCaseItem[] = items.map((item) => {
      const session = this.sessions.get(item.id);
      return {
        ...item,
        stats: statsCases[item.id],
        localStatus: session ? session.status : 'unplayed',
        localProgress: session?.progress ?? 0,
        localQuestionCount: session?.history.length ?? 0,
        localGrade: session?.revealData?.grade,
      };
    });

    const localSummary = {
      solved: enriched.filter((c) => c.localStatus === 'solved').length,
      playing: enriched.filter((c) => c.localStatus === 'playing').length,
      total: enriched.length,
    };

    if (filters?.size && filters.size !== 'all') {
      enriched = enriched.filter((c) => c.size === filters.size);
    }
    if (filters?.category && filters.category !== 'all') {
      enriched = enriched.filter((c) => c.category === filters.category);
    }
    if (filters?.unplayedOnly) {
      enriched = enriched.filter((c) => c.localStatus === 'unplayed');
    }

    if (filters?.sort === 'hot') {
      enriched.sort((a, b) => (b.stats?.hotScore ?? 0) - (a.stats?.hotScore ?? 0));
    } else if (filters?.sort === 'brainburn') {
      enriched.sort(
        (a, b) =>
          (b.stats?.brainburn ?? 0) - (a.stats?.brainburn ?? 0) || b.difficulty - a.difficulty,
      );
    } else if (filters?.sort === 'newest') {
      enriched.reverse();
    }

    return {
      cases: enriched,
      statsUpdatedAt: this.statsCache?.updatedAt,
      localSummary,
    };
  }

  async getCaseById(caseId: string): Promise<NormalizedTurtleSoupCase | null> {
    await this.refreshRemoteIfStale();
    if (!this.indexCache?.cases.some(item => item.id === caseId)) return null;
    if (this.caseCache.has(caseId)) {
      return this.caseCache.get(caseId)!;
    }

    // Check local dist/cases/<id>.json
    const localPath = path.join(this.localDistDir, 'cases', `${caseId}.json`);
    if (fs.existsSync(localPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(localPath, 'utf8')) as NormalizedTurtleSoupCase;
        this.caseCache.set(caseId, parsed);
        return parsed;
      } catch {
        // ignore
      }
    }

    // Check local cache dir
    const cachedPath = path.join(this.dataDir, 'cases', `${caseId}.json`);
    if (fs.existsSync(cachedPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(cachedPath, 'utf8')) as NormalizedTurtleSoupCase;
        this.caseCache.set(caseId, parsed);
        return parsed;
      } catch {
        // ignore
      }
    }

    // Fetch on-demand from remote static CDN
    const remoteCase = await this.fetchJsonWithEtag<NormalizedTurtleSoupCase>(
      `${this.remoteBaseUrl}/cases/${encodeURIComponent(caseId)}.json`,
    );
    if (remoteCase) {
      this.caseCache.set(caseId, remoteCase);
      try {
        fs.mkdirSync(path.join(this.dataDir, 'cases'), { recursive: true });
        fs.writeFileSync(cachedPath, JSON.stringify(remoteCase), 'utf8');
      } catch {
        // ignore
      }
      return remoteCase;
    }

    return null;
  }

  async pickRandomCase(options?: {
    size?: string;
    excludeCaseId?: string;
    preferUnplayed?: boolean;
  }): Promise<NormalizedTurtleSoupCase | null> {
    const { cases } = await this.getCatalog({ size: options?.size });
    if (cases.length === 0) return null;

    let pool = cases.filter((c) => c.id !== options?.excludeCaseId);
    if (pool.length === 0) pool = cases;

    if (options?.preferUnplayed) {
      const unplayed = pool.filter((c) => c.localStatus === 'unplayed');
      if (unplayed.length > 0) pool = unplayed;
    }

    const picked = pool[Math.floor(Math.random() * pool.length)];
    return this.getCaseById(picked.id);
  }

  getSession(caseId: string): SoupSessionState | undefined {
    return this.sessions.get(caseId);
  }

  listSessions(): SoupSessionState[] {
    const activeIds = new Set(this.indexCache?.cases.map(item => item.id));
    return [...this.sessions.values()]
      .filter(session => activeIds.has(session.caseId))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  saveSession(session: SoupSessionState): void {
    this.sessions.set(session.caseId, session);
    this.persistSessions();
  }

  resetSession(caseId: string): void {
    this.sessions.delete(caseId);
    this.persistSessions();
  }

  createInitialSession(soup: NormalizedTurtleSoupCase): SoupSessionState {
    const now = Date.now();
    const session: SoupSessionState = {
      caseId: soup.id,
      title: soup.title,
      size: soup.size,
      category: soup.category,
      difficulty: soup.difficulty,
      author: soup.author,
      presentation: soup.presentation,
      surface: soup.surface,
      hostOpening: soup.host_opening,
      history: [],
      unlockedFacts: [],
      progress: 0,
      hintsRemaining: 3,
      usedHints: [],
      status: 'playing',
      startedAt: now,
      updatedAt: now,
      discussionUrl: soup.discussion_url,
      discussionNumber: soup.discussion_number,
    };
    this.saveSession(session);
    return session;
  }
}
