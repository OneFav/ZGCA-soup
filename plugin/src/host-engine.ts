import { ModelCallError, type LlmClient, type LlmMessage } from './llm-adapter.js';
import { CLARIFICATION_PROMPTS, HOST_ANSWER, ROLE_LABELS, clarificationToken, playerReply } from './types.js';
import type {
  HostTurnResult,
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

export class StaleQuestionError extends Error {}

export class HostEngine {
  constructor(private readonly llm: LlmClient) {}

  buildSystemPrompt(soup: NormalizedTurtleSoupCase, unlockedIds: Set<string>): string {
    const factsBlock = soup.key_facts
      .map(
        (f) =>
          `- [${f.id}] (${unlockedIds.has(f.id) ? '已解锁' : '未解锁'}, 权重${f.weight}): ${f.fact}`,
      )
      .join('\n');

    return [
      '你是海龟汤主持人，负责判定玩家的是非题。',
      '',
      `【汤名】${soup.title}（${soup.category} / 难度${soup.difficulty}）`,
      `【汤面】\n${soup.surface}`,
      '汤面保留原始字体标记：amber=黄/橙，cyan=青蓝，emerald=绿，red=红，violet=紫，muted=灰。颜色修饰台词或人物时，玩家可直接用颜色指代该人物。物品、数字的着色只表示强调。',
      ...Object.entries(ROLE_LABELS).flatMap(([key, label]) => {
        const role = soup.role_refs?.[key as keyof typeof ROLE_LABELS];
        return role ? [`【本题指代：${label}】${role}`] : [];
      }),
      `【完整汤底（严禁提前剧透）】\n${soup.bottom}`,
      `【核心真相节点 key_facts】\n${factsBlock}`,
      ...soup.misconceptions.map(m => `【题作者的误区说明】${m.trigger}：${m.nudge}`),
      '',
      '【主持铁律】',
      '1. 只输出一个合法 JSON 对象，不要输出任何额外解释或 Markdown。',
      '2. 字段格式严格为：',
      '   {"verdict":"yes|no|irrelevant|key|clarify","newly_unlocked_fact_ids":[],"auto_solved":false}',
      '玩家说“黄色”“黄字的人”等，优先指对应台词的说话者。说“我”默认是故事的叙述者，明确引用台词时则是该句的发言人。“我想问”“我是指”是玩家在发言。说话者、话里提到的人、衣服的颜色要分清。角色表是私密裁判资料。',
      '结合当前场景区分原计划、人物以为会发生的事和实际结局。口语里的“本来是不是死了”可能只是在问结局，能确定意思就直接判。若人物、时间或意思有几种合理解释且会影响答案，先返回 clarify。开局只问“他/她死了吗”且有多个候选时，不要擅自代入某人。仅因题中没有设定某个无关细节，无需追问。',
      'clarify 时额外返回 clarification_kind（person=哪位人物，time=哪个时间点，reference=哪段原话，outcome=原先预期还是实际结果，meaning=其他含义不清），节点数组必须为空，auto_solved 必须为 false。无需输出追问正文。',
      '遇到“玩家对上一题的补充”，请接上最后一条历史中的原问题及历次澄清，判定补全后的命题；仍不足时可继续澄清。遇到“当前独立提问”，按新问题判定。',
      '3. 每轮都按完整汤底判断当前问题的实际含义。历史问答只用于理解指代和追问，与汤底冲突时以汤底为准。',
      '4. 汤底直接支持或可明确推知的回答 yes，包括近义说法、上位概念、主题关联。问到正确的大方向就肯定，不要求玩家已经猜出具体反转。',
      '5. 与汤底矛盾的回答 no。汤底没有设定且无法推断的细节回答 irrelevant。请特别留意否定和反问。',
      '6. 只有玩家的推理已明确说出尚未解锁节点的核心事实时才回答 key，并列出相应 id。其余判定的 newly_unlocked_fact_ids 一律为空数组。',
      '7. 由程序展示判定或中性的澄清短句；请勿生成解说或夹带提示。',
      '8. 只有玩家已还原核心因果经过或解锁全部关键事实时，才将 auto_solved 设为 true。',
    ].join('\n');
  }

  buildHistoryMessages(history: QaHistoryEntry[], question: string, followingUp = false): LlmMessage[] {
    const recent = history.slice(-MAX_HISTORY_TURNS).map(entry => ({
      question: entry.question, clarifications: entry.clarifications, reply: playerReply(entry),
    }));
    const content = recent.length
      ? JSON.stringify({ 历史问答: recent, [followingUp ? '玩家对上一题的补充' : '当前独立提问']: question })
      : question;
    return [{ role: 'user', content }];
  }

  async evaluateQuestion(
    soup: NormalizedTurtleSoupCase,
    history: QaHistoryEntry[],
    unlockedIds: Set<string>,
    question: string,
    signal?: AbortSignal,
    followingUp = false,
  ): Promise<HostTurnResult> {
    const system = this.buildSystemPrompt(soup, unlockedIds);
    const messages = this.buildHistoryMessages(history, question, followingUp);
    let raw: string;
    try {
      raw = await this.llm.complete({ system, messages, maxTokens: 2048, signal });
    } catch (err) {
      if (err instanceof ModelCallError) throw err;
      throw new ModelCallError('主持模型暂时无法回答，请检查模型连接后重试。');
    }

    const parsed = extractJsonObject(raw);
    const verdict = parsed?.verdict;
    const ids = parsed?.newly_unlocked_fact_ids;
    const autoSolved = parsed?.auto_solved;
    if (verdict === 'clarify' && Array.isArray(ids) && ids.length === 0 && autoSolved === false) {
      const kind = parsed?.clarification_kind;
      if (typeof kind === 'string' && Object.hasOwn(CLARIFICATION_PROMPTS, kind)) {
        return {
          verdict, reply: CLARIFICATION_PROMPTS[kind as keyof typeof CLARIFICATION_PROMPTS],
          newly_unlocked_fact_ids: [], auto_solved: false,
        };
      }
    }
    const availableIds = new Set(soup.key_facts.filter(f => !unlockedIds.has(f.id)).map(f => f.id));
    if (
      (verdict !== 'yes' && verdict !== 'no' && verdict !== 'irrelevant' && verdict !== 'key') ||
      typeof autoSolved !== 'boolean' ||
      !Array.isArray(ids) || !ids.every(id => typeof id === 'string' && availableIds.has(id)) ||
      (verdict === 'key') !== (ids.length > 0) ||
      (autoSolved && (verdict === 'no' || verdict === 'irrelevant'))
    ) {
      throw new ModelCallError('主持模型未返回有效判定，请重新提问。');
    }

    const newly = [...new Set<string>(ids)];
    return {
      verdict,
      reply: HOST_ANSWER[verdict],
      newly_unlocked_fact_ids: newly,
      auto_solved: autoSolved || (newly.length > 0 && newly.length === availableIds.size),
    };
  }

  async ask(
    soup: NormalizedTurtleSoupCase,
    session: SoupSessionState,
    question: string,
    signal?: AbortSignal,
    replyTo?: string | null,
  ): Promise<{ turn: HostTurnResult; session: SoupSessionState; newlyUnlockedFacts: KeyFact[] }> {
    const unlockedIds = new Set(session.unlockedFacts.map((f) => f.id));
    const last = session.history.at(-1);
    const pending = replyTo !== null && last?.verdict === 'clarify' ? last : undefined;
    if (replyTo != null && clarificationToken(pending) !== replyTo) {
      throw new StaleQuestionError('这条追问已更新，请从题库重新进入本题后继续。');
    }
    const turn = await this.evaluateQuestion(soup, session.history, unlockedIds, question, signal, !!pending);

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
    const progress = turn.auto_solved || session.status === 'solved'
      ? 100
      : calculateProgress(soup.key_facts, new Set(updatedUnlocked.map((f) => f.id)));

    const entry: QaHistoryEntry = {
      id: pending?.id ?? `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      question: pending?.question ?? question.trim(),
      ...(pending && {
        clarifications: [...(pending.clarifications ?? []), { prompt: pending.reply, answer: question.trim() }],
      }),
      verdict: turn.verdict,
      reply: turn.reply,
      unlockedFactIds: newlyUnlockedFacts.map((f) => f.id),
      timestamp: pending?.timestamp ?? Date.now(),
    };

    const nextSession: SoupSessionState = {
      ...session,
      history: [...(pending ? session.history.slice(0, -1) : session.history), entry],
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
          `【汤面】${soup.surface}`,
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
