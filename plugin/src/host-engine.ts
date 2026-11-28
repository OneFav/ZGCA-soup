import { stripSurfaceMarkup } from './markup-parser.js';
import type { LlmClient, LlmMessage } from './llm-adapter.js';
import type {
  HostTurnResult,
  HostVerdict,
  KeyFact,
  NormalizedTurtleSoupCase,
  QaHistoryEntry,
  RevealResult,
  SoupSessionState,
} from './types.js';

const MAX_HISTORY_TURNS = 12;

export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const candidates: string[] = [trimmed];

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    candidates.unshift(fenceMatch[1].trim());
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

function normalizeVerdict(raw: unknown): HostVerdict {
  if (raw === 'yes' || raw === 'no' || raw === 'irrelevant' || raw === 'key') {
    return raw;
  }
  const s = String(raw ?? '').toLowerCase();
  if (s.includes('key') || s.includes('关键')) return 'key';
  if (s.includes('yes') || s === '是') return 'yes';
  if (s.includes('no') || s.includes('不')) return 'no';
  return 'irrelevant';
}

function clampReply(reply: string, maxLen = 36): string {
  const clean = reply.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export function calculateProgress(allFacts: KeyFact[], unlockedIds: Set<string>): number {
  const totalWeight = allFacts.reduce((sum, f) => sum + f.weight, 0);
  if (totalWeight <= 0) return 0;
  const unlockedWeight = allFacts
    .filter((f) => unlockedIds.has(f.id))
    .reduce((sum, f) => sum + f.weight, 0);
  return Math.min(100, Math.round((unlockedWeight / totalWeight) * 100));
}

export function calculateGrade(
  status: 'solved' | 'revealed',
  progress: number,
  questionsAsked: number,
  hintsUsed: number,
  size: NormalizedTurtleSoupCase['size'],
): 'S' | 'A' | 'B' {
  if (status === 'revealed' && progress < 70) return 'B';
  const parQuestions = size === 'quick' ? 8 : size === 'standard' ? 14 : 22;
  if (progress >= 90 && hintsUsed === 0 && questionsAsked <= parQuestions) return 'S';
  if (progress >= 65 && hintsUsed <= 2) return 'A';
  return 'B';
}

/**
 * Offline deterministic fallback judge when no LLM is configured.
 * Matches keywords against key_facts, misconceptions, and bottom so local UI demos stay playable.
 */
function fallbackJudge(
  soup: NormalizedTurtleSoupCase,
  question: string,
  alreadyUnlocked: Set<string>,
): HostTurnResult {
  const q = question.toLowerCase();

  for (const m of soup.misconceptions) {
    const tokens = m.trigger
      .split(/[\s、，,\/或]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    if (tokens.some((t) => q.includes(t.toLowerCase()))) {
      return {
        verdict: 'no',
        reply: clampReply(m.nudge, 34),
        newly_unlocked_fact_ids: [],
        auto_solved: false,
      };
    }
  }

  const newlyUnlocked: string[] = [];
  for (const kf of soup.key_facts) {
    if (alreadyUnlocked.has(kf.id)) continue;
    const segments = kf.fact
      .replace(/[，。！？、；：“”‘’（）()]/g, ' ')
      .split(/\s+/)
      .filter((s) => s.length >= 2);
    let hits = 0;
    for (const seg of segments) {
      for (let i = 0; i <= seg.length - 2; i++) {
        const bi = seg.slice(i, i + 2);
        if (q.includes(bi.toLowerCase())) {
          hits++;
          break;
        }
      }
    }
    if (hits >= 2 || (segments.length <= 2 && hits >= 1)) {
      newlyUnlocked.push(kf.id);
    }
  }

  if (newlyUnlocked.length > 0) {
    const nextUnlocked = new Set([...alreadyUnlocked, ...newlyUnlocked]);
    const allSolved = soup.key_facts.every((f) => nextUnlocked.has(f.id));
    return {
      verdict: 'key',
      reply: allSolved ? '全部核心线索已命中，真相呼之欲出！' : '是！非常关键，你已经摸到核心了！',
      newly_unlocked_fact_ids: newlyUnlocked,
      auto_solved: allSolved,
    };
  }

  // Soft check against bottom text
  const bottomClean = soup.bottom.replace(/[，。！？、；：\s]/g, '');
  let bottomHits = 0;
  for (let i = 0; i <= q.length - 2; i++) {
    const bi = q.slice(i, i + 2);
    if (!/[吗呢啊吧是不有没有什么怎么为什么]/.test(bi) && bottomClean.includes(bi)) {
      bottomHits++;
    }
  }
  if (bottomHits >= 2) {
    return {
      verdict: 'yes',
      reply: '是，方向不错，顺着这个细节深挖。',
      newly_unlocked_fact_ids: [],
      auto_solved: false,
    };
  }

  return {
    verdict: 'no',
    reply: '不是这样，换个角度重新审视汤面吧。',
    newly_unlocked_fact_ids: [],
    auto_solved: false,
  };
}

export class HostEngine {
  constructor(private readonly llm: LlmClient) {}

  buildSystemPrompt(soup: NormalizedTurtleSoupCase, unlockedIds: Set<string>): string {
    const factsBlock = soup.key_facts
      .map(
        (f) =>
          `- [${f.id}] (${unlockedIds.has(f.id) ? '已解锁' : '未解锁'}, 权重${f.weight}): ${f.fact}`,
      )
      .join('\n');

    const misconceptionsBlock =
      soup.misconceptions.length > 0
        ? soup.misconceptions.map((m) => `- 若玩家猜「${m.trigger}」→ 轻引导：「${m.nudge}」`).join('\n')
        : '（无）';

    return [
      '你是一位富有氛围感、反应敏捷的海龟汤（情境推理）AI 主持人。',
      '你的职责是根据下方真相回答玩家的是非题，并严格以 JSON 格式输出。',
      '',
      `【汤名】${soup.title}（${soup.category} / 难度${soup.difficulty}）`,
      `【汤面】\n${stripSurfaceMarkup(soup.surface)}`,
      `【完整汤底（严禁提前剧透）】\n${soup.bottom}`,
      `【核心真相节点 key_facts】\n${factsBlock}`,
      `【常见误区轻引导】\n${misconceptionsBlock}`,
      '',
      '【主持铁律】',
      '1. 只输出一个合法 JSON 对象，不要输出任何额外解释或 Markdown。',
      '2. 字段格式严格为：',
      '   {"verdict":"yes|no|irrelevant|key","reply":"不超过25字的俏皮/有氛围感短回","newly_unlocked_fact_ids":["f1"],"auto_solved":false}',
      '3. verdict 含义：yes=是；no=不是；irrelevant=无关/不重要；key=是，且命中了未解锁的关键真相！',
      '4. 只有当玩家的提问/推理明确触及某个「未解锁」key_fact 的核心含义时，才将其 id 加入 newly_unlocked_fact_ids，并将 verdict 设为 "key"。',
      '5. reply 必须 <= 25 个汉字，严禁泄露玩家尚未猜到的汤底细节！',
      '6. 当所有核心 key_facts 都已解锁，或玩家已基本完整还原真相时，将 auto_solved 设为 true。',
    ].join('\n');
  }

  buildHistoryMessages(history: QaHistoryEntry[], question: string): LlmMessage[] {
    const recent = history.slice(-MAX_HISTORY_TURNS);
    const messages: LlmMessage[] = [];
    for (const item of recent) {
      messages.push({ role: 'user', content: item.question });
      messages.push({
        role: 'assistant',
        content: JSON.stringify({
          verdict: item.verdict,
          reply: item.reply,
          newly_unlocked_fact_ids: item.unlockedFactIds,
          auto_solved: false,
        }),
      });
    }
    messages.push({ role: 'user', content: question });
    return messages;
  }

  async evaluateQuestion(
    soup: NormalizedTurtleSoupCase,
    history: QaHistoryEntry[],
    unlockedIds: Set<string>,
    question: string,
    signal?: AbortSignal,
  ): Promise<HostTurnResult> {
    const system = this.buildSystemPrompt(soup, unlockedIds);
    const messages = this.buildHistoryMessages(history, question);
    const validIds = new Set(soup.key_facts.map((f) => f.id));

    try {
      const raw = await this.llm.complete({
        system,
        messages,
        maxTokens: 180,
        temperature: 0.35,
        signal,
      });

      const parsed = extractJsonObject(raw);
      if (parsed) {
        const newly = Array.isArray(parsed.newly_unlocked_fact_ids)
          ? parsed.newly_unlocked_fact_ids
              .map((x) => String(x))
              .filter((id) => validIds.has(id) && !unlockedIds.has(id))
          : [];

        let verdict = normalizeVerdict(parsed.verdict);
        if (newly.length > 0) verdict = 'key';

        const nextUnlocked = new Set([...unlockedIds, ...newly]);
        const allFactsDone = soup.key_facts.every((f) => nextUnlocked.has(f.id));
        const autoSolved = Boolean(parsed.auto_solved) || allFactsDone;
        const reply = clampReply(
          typeof parsed.reply === 'string' && parsed.reply.trim()
            ? parsed.reply
            : verdict === 'key'
              ? '是！非常关键的突破！'
              : verdict === 'yes'
                ? '是。'
                : verdict === 'no'
                  ? '不是。'
                  : '这和真相无关。',
          36,
        );

        return {
          verdict,
          reply,
          newly_unlocked_fact_ids: newly,
          auto_solved: autoSolved,
        };
      }

      // Fault-tolerant fallback if model replied in plain text instead of JSON
      if (raw.trim().length > 0) {
        return {
          verdict: normalizeVerdict(raw),
          reply: clampReply(raw, 36),
          newly_unlocked_fact_ids: [],
          auto_solved: false,
        };
      }
    } catch {
      // Fall through to deterministic local fallback
    }

    return fallbackJudge(soup, question, unlockedIds);
  }

  async ask(
    soup: NormalizedTurtleSoupCase,
    session: SoupSessionState,
    question: string,
    signal?: AbortSignal,
  ): Promise<{ turn: HostTurnResult; session: SoupSessionState; newlyUnlockedFacts: KeyFact[] }> {
    const unlockedIds = new Set(session.unlockedFacts.map((f) => f.id));
    const turn = await this.evaluateQuestion(soup, session.history, unlockedIds, question, signal);

    const newlyUnlockedFacts: KeyFact[] = [];
    for (const id of turn.newly_unlocked_fact_ids) {
      if (!unlockedIds.has(id)) {
        const found = soup.key_facts.find((f) => f.id === id);
        if (found) {
          unlockedIds.add(id);
          newlyUnlockedFacts.push(found);
        }
      }
    }

    const updatedUnlocked = [...session.unlockedFacts, ...newlyUnlockedFacts];
    const progress = turn.auto_solved
      ? 100
      : calculateProgress(soup.key_facts, new Set(updatedUnlocked.map((f) => f.id)));

    const entry: QaHistoryEntry = {
      id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      question: question.trim(),
      verdict: turn.verdict,
      reply: turn.reply,
      unlockedFactIds: newlyUnlockedFacts.map((f) => f.id),
      timestamp: Date.now(),
    };

    const nextSession: SoupSessionState = {
      ...session,
      history: [...session.history, entry],
      unlockedFacts: updatedUnlocked,
      progress,
      status: turn.auto_solved ? 'solved' : session.status,
      updatedAt: Date.now(),
    };

    return { turn, session: nextSession, newlyUnlockedFacts };
  }

  async getHint(
    soup: NormalizedTurtleSoupCase,
    session: SoupSessionState,
    signal?: AbortSignal,
  ): Promise<{ hint: string; session: SoupSessionState }> {
    if (session.hintsRemaining <= 0) {
      throw new Error('本局提示券已用完，可以直接尝试推理或点击「揭晓汤底」。');
    }

    const usedCount = session.usedHints.length;
    let hintText: string | undefined = soup.hints[usedCount];

    if (!hintText) {
      const unlockedIds = new Set(session.unlockedFacts.map((f) => f.id));
      const lockedFacts = soup.key_facts.filter((f) => !unlockedIds.has(f.id));
      const targetFact = lockedFacts[0];

      try {
        const prompt = [
          `【汤面】${stripSurfaceMarkup(soup.surface)}`,
          `【汤底】${soup.bottom}`,
          `【玩家尚未解锁的关键线索】${lockedFacts.map((f) => f.fact).join('；') || '无'}`,
          `【已给过的提示】${session.usedHints.join(' / ') || '无'}`,
          '请给玩家一句 25~45 字的渐进式启发提示：引导思考方向，但绝不能直接说出答案！只输出提示正文。',
        ].join('\n');

        const generated = await this.llm.complete({
          system: '你是海龟汤主持人，只输出一句启发式提示，不剧透汤底。',
          messages: [{ role: 'user', content: prompt }],
          maxTokens: 90,
          temperature: 0.6,
          signal,
        });
        if (generated.trim()) hintText = generated.trim();
      } catch {
        // Fallback to gentle non-spoiler hint
      }

      if (!hintText) {
        hintText = targetFact
          ? `试着围绕「${soup.category}」的常见视角，重新审视汤面里最反常的那个细节。`
          : '你已经非常接近真相了，把已解锁的线索串起来再问一次吧！';
      }
    }

    const nextSession: SoupSessionState = {
      ...session,
      hintsRemaining: session.hintsRemaining - 1,
      usedHints: [...session.usedHints, hintText],
      updatedAt: Date.now(),
    };

    return { hint: hintText, session: nextSession };
  }

  async reveal(
    soup: NormalizedTurtleSoupCase,
    session: SoupSessionState,
    signal?: AbortSignal,
  ): Promise<{ reveal: RevealResult; session: SoupSessionState }> {
    const finalStatus: 'solved' | 'revealed' =
      session.status === 'solved' || session.progress >= 100 ? 'solved' : 'revealed';
    const unlockedIds = session.unlockedFacts.map((f) => f.id);
    const grade = calculateGrade(
      finalStatus,
      session.progress,
      session.history.length,
      session.usedHints.length,
      soup.size,
    );

    let review = '';
    try {
      const prompt = [
        `汤名：《${soup.title}》，玩家共提问 ${session.history.length} 次，使用提示 ${session.usedHints.length} 次，还原度 ${session.progress}%，评级 ${grade}。`,
        `最近提问：${session.history.slice(-4).map((h) => h.question).join(' / ') || '直接揭晓'}`,
        '请用 1~2 句轻松俏皮的话（<=55字）做复盘点评，只输出点评正文。',
      ].join('\n');
      const generated = await this.llm.complete({
        system: '你是幽默风趣的海龟汤馆老板，擅长给玩家做简短复盘点评。',
        messages: [{ role: 'user', content: prompt }],
        maxTokens: 100,
        temperature: 0.7,
        signal,
      });
      review = generated.trim();
    } catch {
      // Fallback review below
    }

    if (!review) {
      review =
        grade === 'S'
          ? '直觉如手术刀般精准，一滴汤都没洒就直击真相！'
          : grade === 'A'
            ? '思路清晰、抽丝剥茧，已经颇具名侦探风范了！'
            : '这碗汤确实有点绕，喝完汤底再开下一碗手感会更好！';
    }

    const reveal: RevealResult = {
      bottom: soup.bottom,
      allFacts: soup.key_facts,
      unlockedFactIds: unlockedIds,
      grade,
      review,
      questionsAsked: session.history.length,
      hintsUsed: session.usedHints.length,
      discussionUrl: soup.discussion_url,
      discussionNumber: soup.discussion_number,
    };

    const nextSession: SoupSessionState = {
      ...session,
      status: finalStatus,
      revealData: reveal,
      updatedAt: Date.now(),
    };

    return { reveal, session: nextSession };
  }
}
