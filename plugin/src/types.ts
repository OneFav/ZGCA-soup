export type CaseSize = 'quick' | 'standard' | 'deep';
export type CaseCategory = '清汤' | '红汤' | '黑汤' | '变格' | '脑洞';
export type PresentationTheme = 'classic' | 'crimson' | 'noir' | 'note' | 'rule';
export type PresentationFont = 'sans' | 'serif' | 'mono' | 'handwriting';
export type PresentationAccent = 'red' | 'amber' | 'emerald' | 'cyan' | 'violet' | 'zinc';

export type AllowedMarkupTag =
  | 'red'
  | 'amber'
  | 'emerald'
  | 'cyan'
  | 'violet'
  | 'muted'
  | 'mono'
  | 'serif'
  | 'hand'
  | 'strike'
  | 'shake';

export type MarkupNode =
  | { type: 'text'; value: string }
  | { type: 'styled'; tag: AllowedMarkupTag; value: string };

export interface CasePresentation {
  theme?: PresentationTheme;
  font?: PresentationFont;
  accent?: PresentationAccent;
}

export interface KeyFact {
  id: string;
  fact: string;
  weight: number;
}

export interface RawKeyFact {
  id?: string;
  fact: string;
  weight?: number;
}

export interface Misconception {
  trigger: string;
  nudge: string;
}

export const ROLE_LABELS = {
  narrator: '叙述中的“我”', amber: '黄字/橙字', cyan: '青蓝字/蓝字',
  emerald: '绿字', red: '红字', violet: '紫字', muted: '灰字',
} as const;

export interface RawTurtleSoupCase {
  id: string;
  title: string;
  author: string;
  size: CaseSize;
  category: CaseCategory;
  difficulty: number;
  tags?: string[];
  content_warning?: string[];
  presentation?: CasePresentation;
  surface: string;
  bottom: string;
  /** Host-only identities for the narrator and speaker colors in this case. */
  role_refs?: Partial<Record<keyof typeof ROLE_LABELS, string>>;
  key_facts: RawKeyFact[];
  misconceptions?: Misconception[];
  hints?: string[];
  host_opening?: string;
}

export interface NormalizedTurtleSoupCase extends Omit<RawTurtleSoupCase, 'key_facts'> {
  tags: string[];
  content_warning: string[];
  presentation: Required<CasePresentation>;
  key_facts: KeyFact[];
  misconceptions: Misconception[];
  hints: string[];
  discussion_url?: string;
  discussion_number?: number;
}

export interface CaseIndexItem {
  id: string;
  title: string;
  author: string;
  size: CaseSize;
  category: CaseCategory;
  difficulty: number;
  tags: string[];
  content_warning: string[];
  presentation: Required<CasePresentation>;
  surface: string;
  host_opening?: string;
  key_fact_count: number;
  discussion_url?: string;
  discussion_number?: number;
}

export interface CaseStatsEntry {
  likes: number;
  mindblown: number;
  brainburn: number;
  comments: number;
  hotScore: number;
  discussionUrl?: string;
  discussionNumber?: number;
}

export interface CaseStatsMap {
  updatedAt: string;
  cases: Record<string, CaseStatsEntry>;
}

export type HostVerdict = 'yes' | 'no' | 'irrelevant' | 'key' | 'clarify';

export const HOST_ANSWER: Record<Exclude<HostVerdict, 'clarify'>, string> = {
  yes: '是',
  no: '不是',
  irrelevant: '无关',
  key: '是',
};

// The model selects the missing information. Only these spoiler-free prompts reach the player.
export const CLARIFICATION_PROMPTS = {
  person: '你指的是哪位人物？可以说字体颜色，或引用一句原话。',
  time: '你指的是故事里的哪个时间点？',
  reference: '你指的是汤面里的哪一句或哪一段？',
  outcome: '你问的是人物原先的预期，还是故事实际发生的结果？',
  meaning: '你具体想确认哪件事？可以换个说法吗？',
} as const;

export function clarificationToken(entry?: QaHistoryEntry): string | undefined {
  if (entry?.verdict === 'clarify') return `${entry.id}/${entry.clarifications?.length ?? 0}`;
}

export function playerReply(turn: { verdict: HostVerdict; reply: string }): string {
  return turn.verdict === 'clarify' ? turn.reply : HOST_ANSWER[turn.verdict];
}

export interface HostTurnResult {
  verdict: HostVerdict;
  reply: string;
  newly_unlocked_fact_ids: string[];
  auto_solved: boolean;
}

export interface QaHistoryEntry {
  clarifications?: Array<{ prompt: string; answer: string }>;
  id: string;
  question: string;
  verdict: HostVerdict;
  reply: string;
  unlockedFactIds: string[];
  timestamp: number;
}

export interface SoupSessionState {
  caseId: string;
  title: string;
  size: CaseSize;
  category: CaseCategory;
  difficulty: number;
  author: string;
  presentation: Required<CasePresentation>;
  surface: string;
  hostOpening?: string;
  history: QaHistoryEntry[];
  unlockedFacts: KeyFact[];
  progress: number;
  hintsRemaining: number;
  usedHints: string[];
  status: 'playing' | 'solved' | 'revealed';
  startedAt: number;
  updatedAt: number;
  discussionUrl?: string;
  discussionNumber?: number;
  revealData?: RevealResult;
}

export interface RevealResult {
  bottom: string;
  allFacts: KeyFact[];
  unlockedFactIds: string[];
  grade: 'S' | 'A' | 'B';
  review: string;
  questionsAsked: number;
  hintsUsed: number;
  discussionUrl?: string;
  discussionNumber?: number;
}

export interface PlaytestTranscriptItem {
  round: number;
  question: string;
  verdict: HostVerdict;
  reply: string;
  newlyUnlockedFactIds: string[];
  progress: number;
}

export interface PlaytestReport {
  roundsPlayed: number;
  solved: boolean;
  progressReached: number;
  estimatedDifficulty: number;
  recommendedSize: CaseSize;
  summary: string;
  issues: string[];
  suggestions: string[];
  transcript: PlaytestTranscriptItem[];
}

export interface AuthorAssistResult {
  yaml: string;
  parsed?: RawTurtleSoupCase;
  notes: string;
}

export interface ReactionSubmitRequest {
  caseId: string;
  reaction: 'THUMBS_UP' | 'HOORAY' | 'ROCKET';
  githubToken?: string;
}

export interface SubmitPrRequest {
  yaml: string;
  githubToken?: string;
  prTitle?: string;
  prBody?: string;
}

export interface SubmitPrResult {
  prUrl: string;
  prNumber: number;
  branch: string;
  filePath: string;
}

export interface CatalogCaseItem extends CaseIndexItem {
  stats?: CaseStatsEntry;
  localStatus?: 'unplayed' | 'playing' | 'solved' | 'revealed';
  localProgress?: number;
  localQuestionCount?: number;
  localGrade?: 'S' | 'A' | 'B';
}
