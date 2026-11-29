import yaml from 'js-yaml';
import { HostEngine, calculateProgress, extractJsonObject } from './host-engine.js';
import { containsRawHtml, parseSurfaceMarkup } from './markup-parser.js';
import type { LlmClient } from './llm-adapter.js';
import type {
  AuthorAssistResult,
  CaseSize,
  NormalizedTurtleSoupCase,
  PlaytestReport,
  PlaytestTranscriptItem,
  QaHistoryEntry,
  RawTurtleSoupCase,
} from './types.js';

function normalizeDraftToCase(raw: RawTurtleSoupCase): NormalizedTurtleSoupCase {
  const count = Math.max(raw.key_facts.length, 1);
  const equalWeight = Math.round((100 / count) * 10) / 10;
  return {
    id: raw.id || 'draft-case',
    title: raw.title || '未命名海龟汤',
    author: raw.author || 'OneFav',
    size: raw.size || 'quick',
    category: raw.category || '清汤',
    difficulty: raw.difficulty || 3,
    tags: raw.tags ?? [],
    content_warning: raw.content_warning ?? [],
    presentation: {
      theme: raw.presentation?.theme ?? 'classic',
      font: raw.presentation?.font ?? 'serif',
      accent: raw.presentation?.accent ?? 'amber',
    },
    surface: raw.surface,
    role_refs: raw.role_refs,
    bottom: raw.bottom,
    key_facts: raw.key_facts.map((kf, idx) => ({
      id: kf.id ?? `f${idx + 1}`,
      fact: kf.fact,
      weight: kf.weight ?? equalWeight,
    })),
    misconceptions: raw.misconceptions ?? [],
    hints: raw.hints ?? [],
    host_opening: raw.host_opening,
  };
}

function buildOfflineAssistedDraft(idea: string, author: string): AuthorAssistResult {
  const slug = `custom-soup-${Date.now().toString(36).slice(-4)}`;
  const parsed: RawTurtleSoupCase = {
    id: slug,
    title: idea.trim().slice(0, 14) || '深夜来信',
    author: author || 'OneFav',
    size: 'quick',
    category: '红汤',
    difficulty: 3,
    tags: ['原创', '反转'],
    content_warning: [],
    presentation: {
      theme: 'crimson',
      font: 'serif',
      accent: 'red',
    },
    surface: `基于你的灵感草稿：\n${idea.trim() || '深夜，男子收到一封来自自己的信，看完后立刻报了警。'}\n\n（可使用 {red:关键词}、{mono:时间}、{shake:细节} 增强汤面氛围）`,
    bottom: '请在此补充完整汤底真相，确保逻辑闭环、没有过度脑洞断层。',
    key_facts: [
      { id: 'f1', fact: '核心反转点一（请替换为具体真相）', weight: 50 },
      { id: 'f2', fact: '核心反转点二（请替换为具体真相）', weight: 50 },
    ],
    misconceptions: [
      { trigger: '灵异或超自然现象', nudge: '这是一碗讲现实逻辑的汤，别往灵异方向想。' },
    ],
    hints: ['注意汤面中反常的时间或称呼细节。', '思考当事人的真实身份或处境。'],
    host_opening: '灯光渐暗，请开始你的第一个是非题……',
  };
  return {
    yaml: yaml.dump(parsed, { lineWidth: 100, noRefs: true }),
    parsed,
    notes: '当前未连接在线模型，已为你生成符合社区 Schema 规范的 YAML 模板草稿，可直接编辑并预览。',
  };
}

export class PlaytestEngine {
  private readonly hostEngine: HostEngine;

  constructor(private readonly llm: LlmClient) {
    this.hostEngine = new HostEngine(llm);
  }

  async assistDraft(
    idea: string,
    author = 'OneFav',
    signal?: AbortSignal,
  ): Promise<AuthorAssistResult> {
    const system = [
      '你是资深海龟汤（情境推理）编辑，擅长把作者的一句话灵感润色为结构化 YAML 案例。',
      '请严格只输出合法的 YAML 内容（不要包在解释文字里），包含以下字段：',
      'id (kebab-case 英文), title (2~20字), author, size (quick|standard|deep), category (清汤|红汤|黑汤|变格|脑洞), difficulty (1~5), tags (最多5个), content_warning (数组),',
      '若使用颜色区分人物，请在 role_refs 按颜色标签填写说话者，并用 narrator 注明叙述者。presentation: { theme: classic|crimson|noir|note|rule, font: sans|serif|mono|handwriting, accent: red|amber|emerald|cyan|violet|zinc },',
      'surface (支持安全行内标记 {red:...} {amber:...} {cyan:...} {mono:...} {serif:...} {hand:...} {strike:...} {shake:...}，严禁 HTML),',
      'bottom (完整严谨的真相), key_facts (数组，每项含 id/fact/weight，权重之和100), misconceptions (trigger/nudge数组), hints (2~3条渐进提示), host_opening。',
    ].join('\n');

    try {
      const raw = await this.llm.complete({
        system,
        messages: [
          {
            role: 'user',
            content: `作者 GitHub 用户名：${author}\n灵感/草稿：\n${idea}\n\n请生成完整合规的 YAML：`,
          },
        ],
        maxTokens: 900,
        temperature: 0.7,
        signal,
      });

      const cleaned = raw
        .replace(/^```(?:ya?ml)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();

      const parsed = yaml.load(cleaned) as RawTurtleSoupCase | undefined;
      if (parsed && typeof parsed === 'object' && parsed.surface && parsed.bottom) {
        if (!parsed.author) parsed.author = author;
        return {
          yaml: yaml.dump(parsed, { lineWidth: 100, noRefs: true }),
          parsed,
          notes: 'AI 已完成汤面润色、氛围配色建议与核心真相节点拆解，建议继续运行「AI 盲猜试玩」体检。',
        };
      }
    } catch {
      // Fallback to template below
    }

    return buildOfflineAssistedDraft(idea, author);
  }

  async runPlaytest(
    input: string | RawTurtleSoupCase,
    maxRounds = 8,
    signal?: AbortSignal,
  ): Promise<PlaytestReport> {
    const rawCase: RawTurtleSoupCase =
      typeof input === 'string' ? (yaml.load(input) as RawTurtleSoupCase) : input;

    if (!rawCase || typeof rawCase !== 'object' || !rawCase.surface || !rawCase.bottom) {
      throw new Error('YAML 缺少必要的 surface / bottom / key_facts 字段，无法开始试玩。');
    }

    const soup = normalizeDraftToCase(rawCase);
    const roundsLimit = Math.min(Math.max(maxRounds, 3), 8);

    const history: QaHistoryEntry[] = [];
    const unlockedIds = new Set<string>();
    const transcript: PlaytestTranscriptItem[] = [];
    let solved = false;

    const fallbackQuestions = [
      '这件事里涉及不止一个人吗？',
      '主角的职业或身体状况是破案的关键吗？',
      '汤面里提到的特定物品或时间点有隐藏含义吗？',
      '有人在事件中刻意伪装或隐瞒了什么吗？',
      '这件事背后存在某种误解或视觉盲区吗？',
      '故事里发生过某种意外或危险吗？',
      '主角最后的举动是因为突然意识到了某个真相吗？',
      '真相和主角过去的经历有关吗？',
    ];

    for (let round = 1; round <= roundsLimit; round++) {
      // Role 1: Blind Guesser (strictly sees ONLY surface + Q&A history)
      let question = '';
      try {
        const qaLog =
          history.length > 0
            ? history
                .map((h, i) => `Q${i + 1}: ${h.question}\nA${i + 1}: ${h.reply}`)
                .join('\n')
            : '（尚未提问）';

        const guesserOut = await this.llm.complete({
          system:
            '你是一名正在玩海龟汤的聪明玩家。你完全不知道汤底，只能根据汤面和历史问答，提出 1 个简洁精准的是非题（不超过30字）。如上一轮主持人要求澄清，直接补充你指的人物、原句或时间点。只输出本轮发言。',
          messages: [
            {
              role: 'user',
              content: `【汤面】\n${soup.surface}\n\n【历史问答】\n${qaLog}\n\n请提出第 ${round} 个是非题：`,
            },
          ],
          maxTokens: 80,
          temperature: 0.65,
          signal,
        });
        question = guesserOut.replace(/^Q\d+[:：]\s*/i, '').trim();
      } catch {
        question = fallbackQuestions[(round - 1) % fallbackQuestions.length];
      }

      if (!question) {
        question = fallbackQuestions[(round - 1) % fallbackQuestions.length];
      }

      // Role 2: Host (reuses HostEngine)
      const turn = await this.hostEngine.evaluateQuestion(
        soup,
        history,
        unlockedIds,
        question,
        signal,
        history.at(-1)?.verdict === 'clarify',
      );

      for (const id of turn.newly_unlocked_fact_ids) {
        unlockedIds.add(id);
      }
      const progress = turn.auto_solved ? 100 : calculateProgress(soup.key_facts, unlockedIds);

      history.push({
        id: `pt_${round}`,
        question,
        verdict: turn.verdict,
        reply: turn.reply,
        unlockedFactIds: turn.newly_unlocked_fact_ids,
        timestamp: Date.now(),
      });

      transcript.push({
        round,
        question,
        verdict: turn.verdict,
        reply: turn.reply,
        newlyUnlockedFactIds: turn.newly_unlocked_fact_ids,
        progress,
      });

      if (turn.auto_solved || progress >= 100) {
        solved = true;
        break;
      }
    }

    const roundsPlayed = transcript.length;
    const finalProgress = transcript[transcript.length - 1]?.progress ?? 0;

    // Heuristic static checks + Role 3: Reviewer
    const issues: string[] = [];
    const suggestions: string[] = [];

    if (containsRawHtml(soup.surface)) {
      issues.push('汤面包含原生 HTML 标签，CI 校验会被拦截。');
      suggestions.push('将 HTML 替换为白名单 `{red:...}` / `{mono:...}` 等安全样式标记。');
    }
    const markupCheck = parseSurfaceMarkup(soup.surface);
    if (markupCheck.errors.length > 0) {
      issues.push(`汤面样式语法存在 ${markupCheck.errors.length} 处错误：${markupCheck.errors[0].message}`);
    }
    if (solved && roundsPlayed <= 2) {
      issues.push(`盲猜者在 ${roundsPlayed} 轮内即秒破，核心反转可能过于明显。`);
      suggestions.push('适当弱化汤面中的直接暗示词，或增加一层信息差。');
    }
    if (!solved && finalProgress < 35) {
      issues.push(`经过 ${roundsPlayed} 轮试探仅解锁 ${finalProgress}% 线索，可能存在推理切入点断层。`);
      suggestions.push('在汤面中埋入 1 个可验证的异常细节，或补充 1~2 条更清晰的 `hints`。');
    }
    if (soup.hints.length === 0) {
      suggestions.push('建议补充 2 条由浅入深的 `hints`，提升卡关玩家的体验。');
    }

    let estimatedDifficulty = soup.difficulty;
    let recommendedSize: CaseSize = soup.size;
    let summary = '';

    if (solved && roundsPlayed <= 3) {
      estimatedDifficulty = 1;
      recommendedSize = 'quick';
    } else if (solved && roundsPlayed <= 6) {
      estimatedDifficulty = 2;
      recommendedSize = 'quick';
    } else if (finalProgress >= 60) {
      estimatedDifficulty = 3;
      recommendedSize = 'standard';
    } else {
      estimatedDifficulty = Math.min(5, Math.max(4, soup.difficulty));
      recommendedSize = soup.key_facts.length >= 4 ? 'deep' : 'standard';
    }

    try {
      const reviewRaw = await this.llm.complete({
        system:
          '你是海龟汤质检官。请根据试玩记录输出一个 JSON 对象：{"estimatedDifficulty":1-5,"recommendedSize":"quick|standard|deep","summary":"一句话体检结论","issues":["问题"],"suggestions":["可落地修改建议"]}。只输出 JSON。',
        messages: [
          {
            role: 'user',
            content: [
              `汤名：${soup.title}（标定规模=${soup.size}，标定难度=${soup.difficulty}）`,
              `汤面：${soup.surface}`,
              `汤底：${soup.bottom}`,
              `试玩结果：共 ${roundsPlayed} 轮，是否破案=${solved}，最终还原度=${finalProgress}%`,
              `试玩记录：\n${transcript.map((t) => `R${t.round} Q:${t.question} -> [${t.verdict}] ${t.reply} (${t.progress}%)`).join('\n')}`,
            ].join('\n'),
          },
        ],
        maxTokens: 320,
        temperature: 0.4,
        signal,
      });

      const parsed = extractJsonObject(reviewRaw);
      if (parsed) {
        if (typeof parsed.estimatedDifficulty === 'number') {
          estimatedDifficulty = Math.min(5, Math.max(1, Math.round(parsed.estimatedDifficulty)));
        }
        if (
          parsed.recommendedSize === 'quick' ||
          parsed.recommendedSize === 'standard' ||
          parsed.recommendedSize === 'deep'
        ) {
          recommendedSize = parsed.recommendedSize;
        }
        if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
          summary = parsed.summary.trim();
        }
        if (Array.isArray(parsed.issues)) {
          for (const item of parsed.issues) {
            const s = String(item).trim();
            if (s && !issues.includes(s)) issues.push(s);
          }
        }
        if (Array.isArray(parsed.suggestions)) {
          for (const item of parsed.suggestions) {
            const s = String(item).trim();
            if (s && !suggestions.includes(s)) suggestions.push(s);
          }
        }
      }
    } catch {
      // Keep heuristic summary
    }

    if (!summary) {
      summary = solved
        ? `盲猜 AI 在第 ${roundsPlayed} 轮成功破案（还原度 ${finalProgress}%），整体推理链路通顺。`
        : `盲猜 AI 在 ${roundsPlayed} 轮内达到 ${finalProgress}% 还原度，建议结合下方体检建议微调汤面或提示。`;
    }

    if (suggestions.length === 0) {
      suggestions.push('结构与难度节奏良好，可以直接点击「一键提 PR」投稿至社区！');
    }

    return {
      roundsPlayed,
      solved,
      progressReached: finalProgress,
      estimatedDifficulty,
      recommendedSize,
      summary,
      issues,
      suggestions,
      transcript,
    };
  }
}
