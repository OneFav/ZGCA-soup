import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseSurfaceMarkup } from './markup-parser.js';
import type {
  AuthorAssistResult,
  CaseCategory,
  CasePresentation,
  CaseSize,
  CatalogCaseItem,
  HostVerdict,
  PlaytestReport,
  PresentationAccent,
  PresentationFont,
  PresentationTheme,
  RevealResult,
  SoupSessionState,
} from './types.js';

const STORAGE_SESSIONS_KEY = 'dsh_turtle_soup_sessions_v1';
const STORAGE_PREFS_KEY = 'dsh_turtle_soup_prefs_v1';
const STORAGE_REACTIONS_KEY = 'dsh_turtle_soup_reactions_v1';

const STYLE_TAG_ID = 'dsh-turtle-soup-styles';

const WIDGET_CSS = `
.dsh-ts-root {
  --ts-bg: #14151a;
  --ts-panel: #1b1d24;
  --ts-panel-2: #232630;
  --ts-border: rgba(255, 255, 255, 0.11);
  --ts-text: #f3f4f6;
  --ts-muted: #9ca3af;
  --ts-accent: #f59e0b;
  --ts-red: #f87171;
  --ts-amber: #fbbf24;
  --ts-emerald: #34d399;
  --ts-cyan: #22d3ee;
  --ts-violet: #a78bfa;
  --ts-zinc: #a1a1aa;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  color: var(--ts-text);
  pointer-events: none;
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 9990;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
}

@media (prefers-color-scheme: light) {
  body:not([data-theme="dark"]) .dsh-ts-root {
    --ts-bg: #ffffff;
    --ts-panel: #f9fafb;
    --ts-panel-2: #f3f4f6;
    --ts-border: rgba(15, 23, 42, 0.12);
    --ts-text: #111827;
    --ts-muted: #6b7280;
    --ts-red: #dc2626;
    --ts-amber: #d97706;
    --ts-emerald: #059669;
    --ts-cyan: #0891b2;
    --ts-violet: #7c3aed;
    --ts-zinc: #52525b;
  }
}

.dsh-ts-fab {
  pointer-events: auto;
  width: 44px;
  height: 44px;
  border-radius: 999px;
  border: 1px solid var(--ts-border);
  background: var(--ts-panel);
  color: var(--ts-text);
  font-size: 21px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  position: relative;
  transition: transform 0.16s ease, box-shadow 0.2s ease;
}

.dsh-ts-fab:hover {
  transform: translateY(-2px) scale(1.04);
}

.dsh-ts-fab-breathing {
  animation: dsh-ts-breathe 2.2s ease-in-out infinite;
}

@keyframes dsh-ts-breathe {
  0%, 100% { box-shadow: 0 0 0 0 rgba(52, 211, 153, 0.35), 0 8px 24px rgba(0, 0, 0, 0.28); }
  50% { box-shadow: 0 0 0 8px rgba(52, 211, 153, 0.08), 0 8px 24px rgba(0, 0, 0, 0.28); }
}

.dsh-ts-drawer {
  pointer-events: auto;
  width: 348px;
  max-width: calc(100vw - 24px);
  height: 600px;
  max-height: calc(100vh - 90px);
  border-radius: 14px;
  border: 1px solid var(--ts-border);
  background: var(--ts-bg);
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.42);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 13px;
}

.dsh-ts-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  background: var(--ts-panel);
  border-bottom: 1px solid var(--ts-border);
  gap: 8px;
}

.dsh-ts-ready-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.16);
  color: var(--ts-emerald);
  border: 1px solid rgba(16, 185, 129, 0.35);
  cursor: pointer;
}

.dsh-ts-ready-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--ts-emerald);
}

.dsh-ts-tabs {
  display: flex;
  gap: 4px;
  padding: 6px 10px;
  background: var(--ts-panel);
  border-bottom: 1px solid var(--ts-border);
}

.dsh-ts-tab {
  flex: 1;
  padding: 5px 8px;
  border-radius: 8px;
  border: none;
  background: transparent;
  color: var(--ts-muted);
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
}

.dsh-ts-tab-active {
  background: var(--ts-panel-2);
  color: var(--ts-text);
}

.dsh-ts-body {
  flex: 1;
  overflow-y: auto;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 5 Card Themes */
.dsh-ts-card {
  border-radius: 10px;
  padding: 12px 13px;
  line-height: 1.7;
  font-size: 13.5px;
  white-space: pre-wrap;
  border: 1px solid var(--ts-border);
}
.dsh-ts-theme-classic {
  background: linear-gradient(180deg, rgba(245, 240, 230, 0.08), rgba(245, 240, 230, 0.03));
  border-left: 3px solid var(--ts-amber);
}
.dsh-ts-theme-crimson {
  background: linear-gradient(160deg, rgba(127, 29, 29, 0.32), rgba(24, 24, 27, 0.92));
  border-color: rgba(248, 113, 113, 0.35);
  border-left: 3px solid var(--ts-red);
}
.dsh-ts-theme-noir {
  background: linear-gradient(180deg, rgba(15, 23, 42, 0.9), rgba(9, 13, 22, 0.95));
  border-color: rgba(148, 163, 184, 0.25);
  border-left: 3px solid var(--ts-cyan);
}
.dsh-ts-theme-note {
  background: linear-gradient(180deg, rgba(254, 243, 199, 0.14), rgba(254, 249, 195, 0.05));
  border: 1px dashed rgba(251, 191, 36, 0.45);
}
.dsh-ts-theme-rule {
  background: repeating-linear-gradient(
    -45deg,
    rgba(24, 24, 27, 0.94),
    rgba(24, 24, 27, 0.94) 10px,
    rgba(39, 39, 42, 0.94) 10px,
    rgba(39, 39, 42, 0.94) 20px
  );
  border-left: 4px solid var(--ts-violet);
}

/* Font families */
.dsh-ts-font-sans { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
.dsh-ts-font-serif { font-family: "Noto Serif SC", "Songti SC", "STSong", Georgia, serif; }
.dsh-ts-font-mono { font-family: "JetBrains Mono", "SF Mono", ui-monospace, monospace; font-size: 12.5px; }
.dsh-ts-font-handwriting { font-family: "Kaiti SC", "STKaiti", "LXGW WenKai", cursive; font-size: 14.5px; }

/* Safe Inline Markup Tokens */
.dsh-ts-tag-red { color: var(--ts-red); font-weight: 600; }
.dsh-ts-tag-amber { color: var(--ts-amber); font-weight: 600; }
.dsh-ts-tag-emerald { color: var(--ts-emerald); font-weight: 600; }
.dsh-ts-tag-cyan { color: var(--ts-cyan); font-weight: 600; }
.dsh-ts-tag-violet { color: var(--ts-violet); font-weight: 600; }
.dsh-ts-tag-muted { color: var(--ts-muted); }
.dsh-ts-tag-mono {
  font-family: "JetBrains Mono", "SF Mono", ui-monospace, monospace;
  font-size: 0.92em;
  padding: 1px 4px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.16);
}
.dsh-ts-tag-serif { font-family: "Noto Serif SC", "Songti SC", Georgia, serif; font-style: italic; }
.dsh-ts-tag-hand { font-family: "Kaiti SC", "STKaiti", "LXGW WenKai", cursive; }
.dsh-ts-tag-strike { text-decoration: line-through; opacity: 0.72; }
.dsh-ts-tag-shake {
  display: inline-block;
  color: var(--ts-red);
  font-weight: 700;
  animation: dsh-ts-shake 0.45s ease-in-out infinite;
}

@keyframes dsh-ts-shake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-0.6px); }
  75% { transform: translateX(0.6px); }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-ts-fab-breathing,
  .dsh-ts-tag-shake {
    animation: none !important;
  }
  .dsh-ts-tag-shake {
    background: rgba(248, 113, 113, 0.18);
    padding: 0 3px;
    border-radius: 3px;
  }
}

.dsh-ts-btn {
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid var(--ts-border);
  background: var(--ts-panel-2);
  color: var(--ts-text);
  cursor: pointer;
  font-size: 12px;
}
.dsh-ts-btn:hover:not(:disabled) { filter: brightness(1.12); }
.dsh-ts-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.dsh-ts-btn-primary {
  background: #2563eb;
  border-color: #3b82f6;
  color: #ffffff;
}

.dsh-ts-input, .dsh-ts-textarea, .dsh-ts-select {
  width: 100%;
  box-sizing: border-box;
  border-radius: 8px;
  border: 1px solid var(--ts-border);
  background: var(--ts-panel);
  color: var(--ts-text);
  padding: 7px 9px;
  font-size: 12.5px;
  outline: none;
}

.dsh-ts-progress-bar {
  height: 6px;
  border-radius: 999px;
  background: var(--ts-panel-2);
  overflow: hidden;
}
.dsh-ts-progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #f59e0b, #10b981);
  transition: width 0.28s ease;
}

.dsh-ts-clue-pill {
  font-size: 11.5px;
  padding: 4px 8px;
  border-radius: 6px;
  background: rgba(16, 185, 129, 0.12);
  border: 1px solid rgba(16, 185, 129, 0.28);
  color: var(--ts-text);
}

.dsh-ts-qa-item {
  padding: 7px 9px;
  border-radius: 8px;
  background: var(--ts-panel);
  border: 1px solid var(--ts-border);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dsh-ts-footer {
  padding: 8px 10px;
  border-top: 1px solid var(--ts-border);
  background: var(--ts-panel);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
`;

function injectStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_TAG_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_TAG_ID;
  style.textContent = WIDGET_CSS;
  document.head.appendChild(style);
}

const VERDICT_BADGE: Record<HostVerdict, { label: string; color: string }> = {
  yes: { label: '✅ 是', color: 'var(--ts-emerald)' },
  no: { label: '❌ 不是', color: 'var(--ts-red)' },
  irrelevant: { label: '⚪ 无关', color: 'var(--ts-muted)' },
  key: { label: '⭐ 是，非常关键！', color: 'var(--ts-amber)' },
};

const SIZE_BADGE: Record<CaseSize, string> = {
  quick: '⚡快汤',
  standard: '🥣标准',
  deep: '🧠大汤',
};

/**
 * Pure-text-node Safe Surface Renderer (zero innerHTML / dangerouslySetInnerHTML).
 */
export function SurfaceRenderer({
  surface,
  presentation,
}: {
  surface: string;
  presentation?: CasePresentation;
}) {
  const theme: PresentationTheme = presentation?.theme ?? 'classic';
  const font: PresentationFont = presentation?.font ?? 'serif';
  const { nodes } = useMemo(() => parseSurfaceMarkup(surface), [surface]);

  return (
    <div className={`dsh-ts-card dsh-ts-theme-${theme} dsh-ts-font-${font}`}>
      {nodes.map((node, idx) =>
        node.type === 'text' ? (
          <React.Fragment key={idx}>{node.value}</React.Fragment>
        ) : (
          <span key={idx} className={`dsh-ts-tag-${node.tag}`}>
            {node.value}
          </span>
        ),
      )}
    </div>
  );
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as T;
}

function saveLocalSessionSnapshot(session: SoupSessionState): void {
  try {
    const raw = localStorage.getItem(STORAGE_SESSIONS_KEY);
    const map: Record<string, SoupSessionState> = raw ? JSON.parse(raw) : {};
    map[session.caseId] = session;
    localStorage.setItem(STORAGE_SESSIONS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function loadPrefs(): { breathingHint: boolean; githubToken: string; authorName: string } {
  try {
    const raw = localStorage.getItem(STORAGE_PREFS_KEY);
    if (raw) return { breathingHint: true, githubToken: '', authorName: 'OneFav', ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return { breathingHint: true, githubToken: '', authorName: 'OneFav' };
}

function savePrefs(prefs: { breathingHint: boolean; githubToken: string; authorName: string }): void {
  try {
    localStorage.setItem(STORAGE_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

type SessionStatuses = ReadonlyMap<string, { running?: boolean }>;

interface OverlayProps {
  useSessionStatus?: (select: (statuses: SessionStatuses) => boolean) => boolean;
}

function hasRunningSession(statuses: SessionStatuses): boolean {
  for (const status of statuses.values()) {
    if (status.running) return true;
  }
  return false;
}

const DEFAULT_DRAFT_YAML = `id: "my-first-soup"
title: "雨夜来电"
author: "OneFav"
size: "quick"
category: "红汤"
difficulty: 2
tags: ["电话", "反转"]
content_warning: []
presentation:
  theme: "crimson"
  font: "serif"
  accent: "red"
surface: |
  凌晨 {mono:02:10}，女子接到一通没有来电显示的电话。
  电话那头只有微弱的呼吸声和 {amber:雨滴打在伞面上} 的声音。
  她听了两秒，立刻反锁了卧室门。
bottom: |
  当晚外面根本没有下雨，雨声其实是屋里浴室淋浴花洒的水声——打电话的人正藏在她家里。
key_facts:
  - id: "f1"
    fact: "当晚外面并没有下雨"
    weight: 50
  - id: "f2"
    fact: "听筒里的雨声其实是她家中浴室花洒的水声，闯入者就在屋里"
    weight: 50
hints:
  - "先确认一下窗外的天气。"
  - "什么室内声音听起来很像下雨？"
host_opening: "夜深人静，听筒里传来了奇怪的水声……"
`;

export function TurtleSoupOverlay(props: OverlayProps) {
  useEffect(() => {
    injectStyles();
  }, []);

  // Phase 3: Observe main DSH conversation running state if available
  const anyMainRunning = props.useSessionStatus?.(hasRunningSession) ?? false;

  const [open, setOpen] = useState(false);
  const [mainReadyBanner, setMainReadyBanner] = useState(false);
  const prevRunningRef = useRef(anyMainRunning);

  useEffect(() => {
    if (prevRunningRef.current && !anyMainRunning && open) {
      setMainReadyBanner(true);
    }
    if (anyMainRunning) {
      setMainReadyBanner(false);
    }
    prevRunningRef.current = anyMainRunning;
  }, [anyMainRunning, open]);

  const [tab, setTab] = useState<'play' | 'catalog' | 'author'>('play');
  const [prefs, setPrefs] = useState(loadPrefs);
  const [session, setSession] = useState<SoupSessionState | null>(null);
  const [catalog, setCatalog] = useState<CatalogCaseItem[]>([]);
  const [localSummary, setLocalSummary] = useState({ solved: 0, playing: 0, total: 0 });
  const [filterSize, setFilterSize] = useState<'all' | CaseSize>('all');
  const [filterCategory, setFilterCategory] = useState<'all' | CaseCategory>('all');
  const [filterUnplayed, setFilterUnplayed] = useState(false);
  const [sortMode, setSortMode] = useState<'default' | 'hot' | 'brainburn' | 'newest'>('default');

  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sentReactions, setSentReactions] = useState<Record<string, string[]>>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_REACTIONS_KEY) || '{}');
    } catch {
      return {};
    }
  });

  // Authoring state (Phase 2)
  const [ideaInput, setIdeaInput] = useState('');
  const [draftYaml, setDraftYaml] = useState(DEFAULT_DRAFT_YAML);
  const [previewTheme, setPreviewTheme] = useState<PresentationTheme>('crimson');
  const [previewFont, setPreviewFont] = useState<PresentationFont>('serif');
  const [previewAccent, setPreviewAccent] = useState<PresentationAccent>('red');
  const [assistNotes, setAssistNotes] = useState<string | null>(null);
  const [playtestReport, setPlaytestReport] = useState<PlaytestReport | null>(null);
  const [prStatus, setPrStatus] = useState<string | null>(null);
  const [authorBusy, setAuthorBusy] = useState(false);

  const qaBottomRef = useRef<HTMLDivElement | null>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (filterSize !== 'all') qs.set('size', filterSize);
      if (filterCategory !== 'all') qs.set('category', filterCategory);
      if (filterUnplayed) qs.set('unplayedOnly', 'true');
      if (sortMode !== 'default') qs.set('sort', sortMode);
      const data = await apiJson<{
        cases: CatalogCaseItem[];
        localSummary: { solved: number; playing: number; total: number };
      }>(`/api/turtle-soup/catalog?${qs.toString()}`);
      setCatalog(data.cases);
      setLocalSummary(data.localSummary);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, [filterSize, filterCategory, filterUnplayed, sortMode]);

  const startCase = useCallback(
    async (opts: { caseId?: string; random?: boolean; size?: string; reset?: boolean }) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const data = await apiJson<{ session: SoupSessionState }>('/api/turtle-soup/session/start', {
          method: 'POST',
          body: JSON.stringify({
            ...opts,
            excludeCaseId: opts.random ? session?.caseId : undefined,
          }),
        });
        setSession(data.session);
        saveLocalSessionSnapshot(data.session);
        setTab('play');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [session?.caseId],
  );

  // Auto-load catalog & resume last quick/active soup when widget opens
  useEffect(() => {
    if (!open) return;
    loadCatalog();
    if (!session) {
      apiJson<{ sessions: SoupSessionState[] }>('/api/turtle-soup/sessions')
        .then(({ sessions }) => {
          const active = sessions.find((s) => s.status === 'playing') ?? sessions[0];
          if (active) {
            setSession(active);
          } else {
            return startCase({ random: true, size: 'quick' });
          }
        })
        .catch(() => startCase({ random: true, size: 'quick' }));
    }
  }, [open, loadCatalog]);

  useEffect(() => {
    qaBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session?.history.length, session?.revealData]);

  const handleAsk = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!session || !question.trim() || loading) return;
    const q = question.trim();
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await apiJson<{ session: SoupSessionState }>('/api/turtle-soup/session/ask', {
        method: 'POST',
        body: JSON.stringify({ caseId: session.caseId, question: q }),
      });
      setQuestion('');
      setSession(data.session);
      saveLocalSessionSnapshot(data.session);
      if (data.session.status === 'solved' && !data.session.revealData) {
        const rev = await apiJson<{ session: SoupSessionState; reveal: RevealResult }>(
          '/api/turtle-soup/session/reveal',
          { method: 'POST', body: JSON.stringify({ caseId: session.caseId }) },
        );
        setSession(rev.session);
        saveLocalSessionSnapshot(rev.session);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleHint = async () => {
    if (!session || loading) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await apiJson<{ session: SoupSessionState }>('/api/turtle-soup/session/hint', {
        method: 'POST',
        body: JSON.stringify({ caseId: session.caseId }),
      });
      setSession(data.session);
      saveLocalSessionSnapshot(data.session);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleReveal = async () => {
    if (!session || loading) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await apiJson<{ session: SoupSessionState }>('/api/turtle-soup/session/reveal', {
        method: 'POST',
        body: JSON.stringify({ caseId: session.caseId }),
      });
      setSession(data.session);
      saveLocalSessionSnapshot(data.session);
      loadCatalog();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleReaction = async (reaction: 'THUMBS_UP' | 'HOORAY' | 'ROCKET') => {
    if (!session) return;
    const prev = sentReactions[session.caseId] ?? [];
    if (prev.includes(reaction)) return;
    const next = { ...sentReactions, [session.caseId]: [...prev, reaction] };
    setSentReactions(next);
    try {
      localStorage.setItem(STORAGE_REACTIONS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    try {
      await apiJson('/api/turtle-soup/reaction', {
        method: 'POST',
        body: JSON.stringify({
          caseId: session.caseId,
          reaction,
          githubToken: prefs.githubToken || undefined,
        }),
      });
    } catch {
      // silent feedback
    }
  };

  // Extract surface from draftYaml for live preview
  const previewSurface = useMemo(() => {
    const match = draftYaml.match(/surface:\s*\|\s*\n([\s\S]*?)(?:\n[a-z_]+:|\s*$)/);
    if (match?.[1]) {
      return match[1]
        .split('\n')
        .map((l) => l.replace(/^ {2}/, ''))
        .join('\n')
        .trim();
    }
    const inlineMatch = draftYaml.match(/surface:\s*["']?(.+?)["']?\s*$/m);
    return inlineMatch?.[1] ?? '在下方 YAML 的 surface 字段中编辑汤面，此处实时预览样式效果……';
  }, [draftYaml]);

  const handleAuthorAssist = async () => {
    if (!ideaInput.trim() || authorBusy) return;
    setAuthorBusy(true);
    setAssistNotes(null);
    setPrStatus(null);
    try {
      const res = await apiJson<AuthorAssistResult>('/api/turtle-soup/author/assist', {
        method: 'POST',
        body: JSON.stringify({ idea: ideaInput.trim(), author: prefs.authorName || 'OneFav' }),
      });
      setDraftYaml(res.yaml);
      setAssistNotes(res.notes);
      if (res.parsed?.presentation?.theme) setPreviewTheme(res.parsed.presentation.theme);
      if (res.parsed?.presentation?.font) setPreviewFont(res.parsed.presentation.font);
      if (res.parsed?.presentation?.accent) setPreviewAccent(res.parsed.presentation.accent);
    } catch (err) {
      setAssistNotes(`协写失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAuthorBusy(false);
    }
  };

  const handleAuthorPlaytest = async () => {
    if (!draftYaml.trim() || authorBusy) return;
    setAuthorBusy(true);
    setPlaytestReport(null);
    setPrStatus(null);
    try {
      const res = await apiJson<{ report: PlaytestReport }>('/api/turtle-soup/author/playtest', {
        method: 'POST',
        body: JSON.stringify({ yaml: draftYaml, maxRounds: 6 }),
      });
      setPlaytestReport(res.report);
    } catch (err) {
      setPrStatus(`试玩失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAuthorBusy(false);
    }
  };

  const handleSubmitPr = async () => {
    if (!draftYaml.trim() || authorBusy) return;
    setAuthorBusy(true);
    setPrStatus(null);
    try {
      const res = await apiJson<{ prUrl: string; prNumber: number }>(
        '/api/turtle-soup/author/submit-pr',
        {
          method: 'POST',
          body: JSON.stringify({
            yaml: draftYaml,
            githubToken: prefs.githubToken || undefined,
          }),
        },
      );
      setPrStatus(`✅ 投稿成功！PR #${res.prNumber}：${res.prUrl}`);
    } catch (err) {
      setPrStatus(`❌ ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setAuthorBusy(false);
    }
  };

  const handleCopyYaml = () => {
    navigator.clipboard?.writeText(draftYaml);
    setPrStatus('📋 已复制 YAML 到剪贴板，可直接提交到仓库 cases/ 目录。');
  };

  return (
    <div className="dsh-ts-root" data-turtle-soup-widget="true">
      {open && (
        <div className="dsh-ts-drawer" role="dialog" aria-label="DSH 海龟汤社区">
          <div className="dsh-ts-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <span>🐢</span>
              <strong style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {tab === 'play' && session ? session.title : 'DSH 海龟汤馆'}
              </strong>
              {tab === 'play' && session && (
                <span style={{ fontSize: 11, color: 'var(--ts-muted)' }}>
                  {SIZE_BADGE[session.size]}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {mainReadyBanner && (
                <button
                  type="button"
                  className="dsh-ts-ready-pill"
                  onClick={() => {
                    setMainReadyBanner(false);
                    setOpen(false);
                  }}
                  title="主 AI 已完成回复，点击收起小窗返回主对话"
                >
                  <span className="dsh-ts-ready-dot" />
                  主回复已就绪
                </button>
              )}
              <button
                type="button"
                className="dsh-ts-btn"
                onClick={() => startCase({ random: true })}
                title="随机换一碗"
              >
                🎲
              </button>
              <button
                type="button"
                className="dsh-ts-btn"
                onClick={() => setOpen(false)}
                title="收起小窗（进度自动保存）"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="dsh-ts-tabs">
            <button
              type="button"
              className={`dsh-ts-tab ${tab === 'play' ? 'dsh-ts-tab-active' : ''}`}
              onClick={() => setTab('play')}
            >
              🥣 喝汤
            </button>
            <button
              type="button"
              className={`dsh-ts-tab ${tab === 'catalog' ? 'dsh-ts-tab-active' : ''}`}
              onClick={() => {
                setTab('catalog');
                loadCatalog();
              }}
            >
              📚 汤库 ({localSummary.solved}/{localSummary.total})
            </button>
            <button
              type="button"
              className={`dsh-ts-tab ${tab === 'author' ? 'dsh-ts-tab-active' : ''}`}
              onClick={() => setTab('author')}
            >
              ✍️ 创作
            </button>
          </div>

          {errorMsg && (
            <div
              style={{
                padding: '6px 12px',
                background: 'rgba(220,38,38,0.15)',
                color: 'var(--ts-red)',
                fontSize: 12,
              }}
            >
              {errorMsg}
            </div>
          )}

          {/* TAB 1: PLAY */}
          {tab === 'play' && (
            <>
              <div className="dsh-ts-body">
                {!session ? (
                  <div style={{ color: 'var(--ts-muted)', textAlign: 'center', padding: 24 }}>
                    正在端上一碗热腾腾的海龟汤……
                  </div>
                ) : (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 11.5,
                        color: 'var(--ts-muted)',
                      }}
                    >
                      <span>
                        {session.category} · {'★'.repeat(session.difficulty)} · @{session.author}
                      </span>
                      <span>还原度 {session.progress}%</span>
                    </div>

                    <div className="dsh-ts-progress-bar">
                      <div
                        className="dsh-ts-progress-fill"
                        style={{ width: `${session.progress}%` }}
                      />
                    </div>

                    <SurfaceRenderer
                      surface={session.surface}
                      presentation={session.presentation}
                    />

                    {session.hostOpening && session.history.length === 0 && (
                      <div style={{ fontSize: 12, color: 'var(--ts-muted)', fontStyle: 'italic' }}>
                        🐢 {session.hostOpening}
                      </div>
                    )}

                    {/* Unlocked clues board */}
                    {session.unlockedFacts.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <div style={{ fontSize: 11.5, color: 'var(--ts-emerald)', fontWeight: 600 }}>
                          📌 已解锁关键线索 ({session.unlockedFacts.length})
                        </div>
                        {session.unlockedFacts.map((f) => (
                          <div key={f.id} className="dsh-ts-clue-pill">
                            • {f.fact}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Used hints */}
                    {session.usedHints.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {session.usedHints.map((h, i) => (
                          <div
                            key={i}
                            style={{
                              fontSize: 12,
                              padding: '5px 8px',
                              borderRadius: 6,
                              background: 'rgba(245,158,11,0.12)',
                              color: 'var(--ts-amber)',
                            }}
                          >
                            💡 提示 {i + 1}：{h}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Q&A stream */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {session.history.map((item) => {
                        const badge = VERDICT_BADGE[item.verdict];
                        return (
                          <div key={item.id} className="dsh-ts-qa-item">
                            <div style={{ fontWeight: 500 }}>问：{item.question}</div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ color: badge.color, fontWeight: 600, fontSize: 12 }}>
                                {badge.label}
                              </span>
                              <span style={{ color: 'var(--ts-muted)' }}>{item.reply}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Reveal / Post-game card */}
                    {session.revealData && (
                      <div
                        style={{
                          padding: 11,
                          borderRadius: 10,
                          background: 'var(--ts-panel)',
                          border: '1px solid var(--ts-amber)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                          }}
                        >
                          <strong style={{ color: 'var(--ts-amber)' }}>🥣 完整汤底揭晓</strong>
                          <span
                            style={{
                              padding: '2px 8px',
                              borderRadius: 6,
                              background: 'rgba(245,158,11,0.2)',
                              color: 'var(--ts-amber)',
                              fontWeight: 700,
                            }}
                          >
                            评级 {session.revealData.grade}
                          </span>
                        </div>
                        <div style={{ lineHeight: 1.65, whiteSpace: 'pre-wrap' }}>
                          {session.revealData.bottom}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ts-muted)' }}>
                          🐢 复盘：{session.revealData.review}
                        </div>

                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {(
                            [
                              ['THUMBS_UP', '👍 好喝'],
                              ['HOORAY', '🤯 反转'],
                              ['ROCKET', '🔥 烧脑'],
                            ] as const
                          ).map(([code, label]) => {
                            const active = (sentReactions[session.caseId] ?? []).includes(code);
                            return (
                              <button
                                key={code}
                                type="button"
                                className="dsh-ts-btn"
                                style={
                                  active
                                    ? { borderColor: 'var(--ts-emerald)', color: 'var(--ts-emerald)' }
                                    : undefined
                                }
                                onClick={() => handleReaction(code)}
                              >
                                {label}
                              </button>
                            );
                          })}
                          {session.revealData.discussionUrl && (
                            <a
                              href={session.revealData.discussionUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="dsh-ts-btn"
                              style={{ textDecoration: 'none' }}
                            >
                              💬 讨论帖
                            </a>
                          )}
                        </div>

                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="dsh-ts-btn dsh-ts-btn-primary"
                            style={{ flex: 1 }}
                            onClick={() => startCase({ random: true })}
                          >
                            🎲 再来一碗
                          </button>
                          <button
                            type="button"
                            className="dsh-ts-btn"
                            onClick={() => startCase({ caseId: session.caseId, reset: true })}
                          >
                            重玩本汤
                          </button>
                        </div>
                      </div>
                    )}
                    <div ref={qaBottomRef} />
                  </>
                )}
              </div>

              {session && !session.revealData && (
                <form className="dsh-ts-footer" onSubmit={handleAsk}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="dsh-ts-input"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      placeholder="输入是非题，如：主角的身体有特殊情况吗？"
                      disabled={loading}
                    />
                    <button
                      type="submit"
                      className="dsh-ts-btn dsh-ts-btn-primary"
                      disabled={loading || !question.trim()}
                    >
                      {loading ? '…' : '提问'}
                    </button>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <button
                      type="button"
                      className="dsh-ts-btn"
                      onClick={handleHint}
                      disabled={loading || session.hintsRemaining <= 0}
                    >
                      💡 提示 ({session.hintsRemaining})
                    </button>
                    <button
                      type="button"
                      className="dsh-ts-btn"
                      onClick={handleReveal}
                      disabled={loading}
                    >
                      🥣 揭晓汤底
                    </button>
                  </div>
                </form>
              )}
            </>
          )}

          {/* TAB 2: CATALOG & LEADERBOARD */}
          {tab === 'catalog' && (
            <div className="dsh-ts-body">
              <div style={{ display: 'flex', gap: 6 }}>
                <select
                  className="dsh-ts-select"
                  value={filterSize}
                  onChange={(e) => setFilterSize(e.target.value as 'all' | CaseSize)}
                >
                  <option value="all">全部规模</option>
                  <option value="quick">⚡ 快汤</option>
                  <option value="standard">🥣 标准汤</option>
                  <option value="deep">🧠 烧脑大汤</option>
                </select>
                <select
                  className="dsh-ts-select"
                  value={filterCategory}
                  onChange={(e) => setFilterCategory(e.target.value as 'all' | CaseCategory)}
                >
                  <option value="all">全部分类</option>
                  <option value="清汤">清汤</option>
                  <option value="红汤">红汤</option>
                  <option value="黑汤">黑汤</option>
                  <option value="变格">变格</option>
                  <option value="脑洞">脑洞</option>
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <select
                  className="dsh-ts-select"
                  style={{ width: 'auto', flex: 1 }}
                  value={sortMode}
                  onChange={(e) =>
                    setSortMode(e.target.value as 'default' | 'hot' | 'brainburn' | 'newest')
                  }
                >
                  <option value="default">默认排序</option>
                  <option value="hot">🔥 热汤榜</option>
                  <option value="brainburn">🧠 烧脑榜</option>
                  <option value="newest">🆕 新汤速递</option>
                </select>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={filterUnplayed}
                    onChange={(e) => setFilterUnplayed(e.target.checked)}
                  />
                  仅未玩
                </label>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {catalog.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => startCase({ caseId: item.id })}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--ts-border)',
                      background: 'var(--ts-panel)',
                      color: 'var(--ts-text)',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 3,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>{item.title}</strong>
                      <span style={{ fontSize: 11, color: 'var(--ts-muted)' }}>
                        {SIZE_BADGE[item.size]} · {item.category}
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--ts-muted)' }}>
                      <span>
                        {'★'.repeat(item.difficulty)} · @{item.author}
                      </span>
                      <span>
                        {item.localStatus === 'solved'
                          ? `✅ 已破 (${item.localGrade ?? 'A'})`
                          : item.localStatus === 'playing'
                            ? `⏳ ${item.localProgress}%`
                            : item.stats?.hotScore
                              ? `🔥 ${item.stats.hotScore}`
                              : '新汤'}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: AUTHORING, LIVE PREVIEW, AI PLAYTEST & PR */}
          {tab === 'author' && (
            <div className="dsh-ts-body">
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="dsh-ts-input"
                  value={ideaInput}
                  onChange={(e) => setIdeaInput(e.target.value)}
                  placeholder="输入一句话脑洞，让 AI 协写润色成 YAML……"
                />
                <button
                  type="button"
                  className="dsh-ts-btn dsh-ts-btn-primary"
                  onClick={handleAuthorAssist}
                  disabled={authorBusy || !ideaInput.trim()}
                >
                  ✨ 协写
                </button>
              </div>
              {assistNotes && (
                <div style={{ fontSize: 11.5, color: 'var(--ts-emerald)' }}>{assistNotes}</div>
              )}

              {/* Live Presentation Preview */}
              <div style={{ display: 'flex', gap: 4 }}>
                <select
                  className="dsh-ts-select"
                  value={previewTheme}
                  onChange={(e) => setPreviewTheme(e.target.value as PresentationTheme)}
                >
                  <option value="classic">主题: classic</option>
                  <option value="crimson">主题: crimson</option>
                  <option value="noir">主题: noir</option>
                  <option value="note">主题: note</option>
                  <option value="rule">主题: rule</option>
                </select>
                <select
                  className="dsh-ts-select"
                  value={previewFont}
                  onChange={(e) => setPreviewFont(e.target.value as PresentationFont)}
                >
                  <option value="serif">衬线 serif</option>
                  <option value="sans">无衬线 sans</option>
                  <option value="mono">等宽 mono</option>
                  <option value="handwriting">手写体</option>
                </select>
              </div>
              <SurfaceRenderer
                surface={previewSurface}
                presentation={{ theme: previewTheme, font: previewFont, accent: previewAccent }}
              />

              <textarea
                className="dsh-ts-textarea"
                rows={9}
                value={draftYaml}
                onChange={(e) => setDraftYaml(e.target.value)}
                style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11.5 }}
              />

              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="dsh-ts-btn"
                  style={{ flex: 1 }}
                  onClick={handleAuthorPlaytest}
                  disabled={authorBusy}
                >
                  {authorBusy ? '压测中…' : '🤖 让 AI 试猜'}
                </button>
                <button type="button" className="dsh-ts-btn" onClick={handleCopyYaml}>
                  📋 复制 YAML
                </button>
                <button
                  type="button"
                  className="dsh-ts-btn dsh-ts-btn-primary"
                  onClick={handleSubmitPr}
                  disabled={authorBusy}
                >
                  🚀 提 PR
                </button>
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="dsh-ts-input"
                  type="password"
                  value={prefs.githubToken}
                  onChange={(e) => {
                    const next = { ...prefs, githubToken: e.target.value };
                    setPrefs(next);
                    savePrefs(next);
                  }}
                  placeholder="可选：GitHub Token（用于一键提 PR / 点赞同步）"
                />
              </div>

              {prStatus && (
                <div
                  style={{
                    fontSize: 12,
                    padding: 8,
                    borderRadius: 8,
                    background: 'var(--ts-panel)',
                    border: '1px solid var(--ts-border)',
                    wordBreak: 'break-all',
                  }}
                >
                  {prStatus}
                </div>
              )}

              {playtestReport && (
                <div
                  style={{
                    padding: 10,
                    borderRadius: 8,
                    background: 'var(--ts-panel)',
                    border: '1px solid var(--ts-cyan)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    fontSize: 12,
                  }}
                >
                  <strong style={{ color: 'var(--ts-cyan)' }}>
                    🧪 AI 盲猜体检报告（{playtestReport.roundsPlayed} 轮 · 还原度{' '}
                    {playtestReport.progressReached}%）
                  </strong>
                  <div>{playtestReport.summary}</div>
                  <div style={{ color: 'var(--ts-muted)' }}>
                    预估难度：{'★'.repeat(playtestReport.estimatedDifficulty)} · 建议规模：
                    {playtestReport.recommendedSize}
                  </div>
                  {playtestReport.issues.length > 0 && (
                    <div style={{ color: 'var(--ts-red)' }}>
                      ⚠️ 问题：{playtestReport.issues.join('；')}
                    </div>
                  )}
                  <div style={{ color: 'var(--ts-emerald)' }}>
                    💡 建议：{playtestReport.suggestions.join('；')}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Floating 🐢 Trigger Button */}
      <button
        type="button"
        className={`dsh-ts-fab ${!open && anyMainRunning && prefs.breathingHint ? 'dsh-ts-fab-breathing' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title={
          anyMainRunning
            ? '主 AI 正在思考中 — 点击摸鱼喝一碗海龟汤 🐢'
            : 'DSH 海龟汤社区 🐢'
        }
        aria-label="打开海龟汤小窗"
      >
        🐢
      </button>
    </div>
  );
}

interface ClientContextLike {
  slots?: {
    inject: (name: string, factory: () => () => void) => void;
    register: (
      meta: { name: string; id: string; order?: number },
      component: React.ComponentType<OverlayProps>,
    ) => () => void;
  };
}

export const inject = ['slots'];

export function apply(ctx: ClientContextLike): void {
  if (!ctx.slots) return;
  ctx.slots.inject('shell.overlay', () =>
    ctx.slots!.register(
      {
        name: 'shell.overlay',
        id: 'turtle-soup',
        order: 50,
      },
      TurtleSoupOverlay,
    ),
  );
}

export default { inject, apply, TurtleSoupOverlay, SurfaceRenderer };
