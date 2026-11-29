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

export type HostVerdict = 'yes' | 'no' | 'irrelevant' | 'key';

export const HOST_ANSWER: Record<HostVerdict, string> = {
  yes: '是',
  no: '不是',
  irrelevant: '无关',
  key: '是',
};

export interface HostTurnResult {
  verdict: HostVerdict;
  reply: string;
  newly_unlocked_fact_ids: string[];
  auto_solved: boolean;
}

export interface QaHistoryEntry {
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
  localGrade?: 'S' | 'A' | 'B';
}
