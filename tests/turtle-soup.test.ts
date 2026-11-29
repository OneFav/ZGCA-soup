import fs from 'node:fs';
import { Readable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  containsRawHtml,
  parseSurfaceMarkup,
  stripSurfaceMarkup,
} from '../plugin/src/markup-parser.js';
import { CaseStore } from '../plugin/src/case-store.js';
import { HostEngine, calculateGrade, extractJsonObject } from '../plugin/src/host-engine.js';
import { CLARIFICATION_PROMPTS, clarificationToken } from '../plugin/src/types.js';
import { PlaytestEngine } from '../plugin/src/playtest-engine.js';
import { validateYamlDraft } from '../plugin/src/github-pr.js';
import { createTurtleSoupHandler } from '../plugin/src/index.js';
import { createDshLlmClient, ModelCallError, type LlmClient, type LlmCompleteRequest } from '../plugin/src/llm-adapter.js';
import { validateAllCases } from '../scripts/validate-cases.js';
import { buildIndex } from '../scripts/build-index.js';
import { renderPrPreviewMarkdown } from '../scripts/render-pr-preview.js';

describe('Safe Inline Markup Parser', () => {
  it('parses allowlisted tags and escaped braces cleanly', () => {
    const res = parseSurfaceMarkup('凌晨 {mono:00:15}，\\{字面\\} {red:10楼} {shake:微笑}');
    expect(res.errors).toHaveLength(0);
    expect(res.nodes).toEqual([
      { type: 'text', value: '凌晨 ' },
      { type: 'styled', tag: 'mono', value: '00:15' },
      { type: 'text', value: '，{字面} ' },
      { type: 'styled', tag: 'red', value: '10楼' },
      { type: 'text', value: ' ' },
      { type: 'styled', tag: 'shake', value: '微笑' },
    ]);
    expect(stripSurfaceMarkup('凌晨 {mono:00:15}，{red:10楼}')).toBe('凌晨 00:15，10楼');
  });

  it('rejects unknown tags, nested tags, and detects raw HTML', () => {
    expect(parseSurfaceMarkup('{script:alert(1)}').errors.length).toBeGreaterThan(0);
    expect(parseSurfaceMarkup('{red:hello {mono:world}}').errors.length).toBeGreaterThan(0);
    expect(parseSurfaceMarkup('{red:unclosed').errors.length).toBeGreaterThan(0);
    expect(containsRawHtml('hello <script>alert(1)</script>')).toBe(true);
    expect(containsRawHtml('hello {red:safe}')).toBe(false);
  });
});

describe('Case Validation, Index Build & PR Preview', () => {
  it('validates all published cases with zero issues', () => {
    const res = validateAllCases();
    expect(res.ok).toBe(true);
    expect(res.checkedCount).toBeGreaterThanOrEqual(6);
    expect(res.issues).toEqual([]);
  });

  it('builds dist/index.json without leaking bottom or key_facts', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ts-dist-'));
    const { indexItems, cases } = buildIndex({ outDir: tmpDir });
    expect(indexItems.length).toBeGreaterThanOrEqual(6);
    expect(cases.length).toBe(indexItems.length);

    const rawIndex = JSON.parse(fs.readFileSync(path.join(tmpDir, 'index.json'), 'utf8'));
    expect(rawIndex.cases[0].bottom).toBeUndefined();
    expect(rawIndex.cases[0].key_facts).toBeUndefined();
    expect(rawIndex.cases.every((item: object) => !('role_refs' in item))).toBe(true);
    const notebook = cases.find(c => c.id === 'club-1-1-birthday-notebook')!;
    expect(notebook.role_refs?.amber).toContain('特蕾莎');
    expect(fs.existsSync(path.join(tmpDir, 'cases', 'club-1-2-little-black.json'))).toBe(true);
  });

  it('drops retired case files and stats when rebuilding a previous distribution', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soup-rebuild-'));
    const { indexItems } = buildIndex({ outDir: dir });
    const kept = indexItems[0].id;
    const statsPath = path.join(dir, 'stats.json');
    const stats = JSON.parse(fs.readFileSync(statsPath, 'utf8'));
    stats.cases[kept].likes = 9;
    stats.cases['retired-case'] = stats.cases[kept];
    fs.writeFileSync(statsPath, JSON.stringify(stats));
    const oldFile = path.join(dir, 'cases', 'retired-case.json');
    fs.writeFileSync(oldFile, '{}');
    buildIndex({ outDir: dir });
    expect(fs.existsSync(oldFile)).toBe(false);
    const rebuilt = JSON.parse(fs.readFileSync(statsPath, 'utf8'));
    expect(rebuilt.cases['retired-case']).toBeUndefined();
    expect(rebuilt.cases[kept].likes).toBe(9);
  });

  it('omits withdrawn cases from saved games and direct lookup even with a cached copy', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soup-withdrawn-'));
    const { cases } = buildIndex({ outDir: dir });
    const opts = { localDistDir: dir, dataDir: path.join(dir, 'saves'), disableRemote: true };
    const store = new CaseStore(opts);
    const kept = store.createInitialSession(cases[0]);
    const oldId = 'retired-case';
    store.saveSession({ ...kept, caseId: oldId });
    fs.mkdirSync(path.join(opts.dataDir, 'cases'), { recursive: true });
    fs.writeFileSync(path.join(opts.dataDir, 'cases', oldId + '.json'), JSON.stringify({ ...cases[0], id: oldId }));
    const reopened = new CaseStore(opts);
    expect(reopened.listSessions().map(s => s.caseId)).toEqual([kept.caseId]);
    expect(await reopened.getCaseById(oldId)).toBeNull();
    expect((await reopened.getCaseById(kept.caseId))?.id).toBe(kept.caseId);
  });

  it('renders blind-play PR preview with spoiler details block', () => {
    const md = renderPrPreviewMarkdown(['cases/quick/club-1-2-little-black.yaml']);
    expect(md).toContain('<!-- dsh-turtle-soup-preview -->');
    expect(md).toContain('小黑的血');
    expect(md).toContain('<details>');
    expect(md).toContain('点击展开汤底');
  });
});

describe('HostEngine & PlaytestEngine', () => {
  it('extracts JSON from fenced markdown and calculates grades', () => {
    const parsed = extractJsonObject('```json\n{"verdict":"key","reply":"命中核心"}\n```');
    expect(parsed?.verdict).toBe('key');
    expect(calculateGrade('solved', 100, 4, 0, 'quick')).toBe('S');
    expect(calculateGrade('revealed', 40, 10, 2, 'quick')).toBe('B');
  });

  it('runs a full mocked HostEngine gameplay loop (ask -> hint -> reveal)', async () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ts-game-'));
    buildIndex({ outDir: tmpDist });

    const mockLlm: LlmClient = {
      mode: 'dsh-llm',
      async complete() {
        return JSON.stringify({
          verdict: 'key',
          reply: '是！你发现了徒弟弄错的东西！',
          newly_unlocked_fact_ids: ['f1'],
          auto_solved: false,
        });
      },
    };

    const store = new CaseStore({
      localDistDir: tmpDist,
      dataDir: path.join(tmpDist, 'data'),
      disableRemote: true,
    });
    const soup = (await store.getCaseById('club-1-2-little-black'))!;
    const engine = new HostEngine(mockLlm);

    let session = store.createInitialSession(soup);
    const askRes = await engine.ask(soup, session, '徒弟是不是把墨水当成了黑狗血？');
    session = askRes.session;
    expect(askRes.turn.verdict).toBe('key');
    expect(askRes.turn.reply).toBe('是');
    expect(session.history.at(-1)?.reply).toBe('是');
    expect(session.progress).toBe(30);
    expect(session.unlockedFacts).toHaveLength(1);

    const hintRes = await engine.getHint(soup, session);
    session = hintRes.session;
    expect(session.hintsRemaining).toBe(2);
    expect(hintRes.hint.length).toBeGreaterThan(3);

    const revRes = await engine.reveal(soup, session);
    expect(revRes.reveal.bottom).toContain('墨水');
    expect(['S', 'A', 'B']).toContain(revRes.reveal.grade);
  });

  const judgeDist = fs.mkdtempSync(path.join(os.tmpdir(), 'soup-judge-dist-'));
  beforeAll(() => { buildIndex({ outDir: judgeDist }); });

  it('asks the model on every turn, including a repeated question with a wrong historical verdict', async () => {
    const store = new CaseStore({ localDistDir: judgeDist, disableRemote: true, dataDir: judgeDist });
    const soup = (await store.getCaseById('club-1-1-birthday-notebook'))!;
    const question = '与基督教有关吗？';
    const complete = vi.fn(async (_req: LlmCompleteRequest) => JSON.stringify({
      verdict: 'yes', newly_unlocked_fact_ids: [], auto_solved: false,
    }));
    const engine = new HostEngine({ mode: 'dsh-llm', complete });
    let session = store.createInitialSession(soup);
    session.history.push({ id: 'legacy', question, verdict: 'no', reply: '不是。再想想节日。', timestamp: 1, unlockedFactIds: [] });
    for (let i = 0; i < 2; i++) {
      const result = await engine.ask(soup, session, question);
      expect(result.turn.verdict).toBe('yes');
      expect(result.session.progress).toBe(0);
      session = result.session;
    }
    expect(complete).toHaveBeenCalledTimes(2);
    const req = complete.mock.calls[0][0];
    expect(req.system).toContain(soup.bottom);
    expect(req.messages.at(-1)?.content).toContain(question);
    expect(req.messages.at(-1)?.content).toContain('不是');
    expect(req.messages.at(-1)?.content).not.toContain('节日');
  });

  it('resumes multiple clarifications as one question, preserves the color context and rejects stale replies', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soup-clarify-'));
    const options = { localDistDir: judgeDist, disableRemote: true, dataDir };
    const store = new CaseStore(options);
    const soup = (await store.getCaseById('club-1-1-birthday-notebook'))!;
    const first = store.createInitialSession(soup);
    const clarify = (kind: string) => JSON.stringify({
      verdict: 'clarify', clarification_kind: kind, reply: '私密信息', newly_unlocked_fact_ids: [], auto_solved: false,
    });
    const complete = vi.fn<LlmClient['complete']>()
      .mockResolvedValueOnce(clarify('person'))
      .mockResolvedValueOnce(clarify('time'))
      .mockRejectedValueOnce(new ModelCallError('连接中断'))
      .mockResolvedValueOnce(JSON.stringify({ verdict: 'yes', newly_unlocked_fact_ids: [], auto_solved: false }))
      .mockResolvedValueOnce(JSON.stringify({ verdict: 'no', newly_unlocked_fact_ids: [], auto_solved: false }));
    const engine = new HostEngine({ mode: 'dsh-llm', complete });
    const ask = await engine.ask(soup, first, '他死了吗？');
    const firstToken = clarificationToken(ask.session.history[0]);
    expect(ask.turn.reply).toBe(CLARIFICATION_PROMPTS.person);
    expect(ask.session).toMatchObject({ progress: 0, status: 'playing', hintsRemaining: 3, unlockedFacts: [] });
    store.saveSession(ask.session);
    const reloaded = new CaseStore(options).getSession(soup.id)!;
    const second = await engine.ask(soup, reloaded, '黄字。', undefined, firstToken);
    expect(second.session.history).toHaveLength(1);
    const secondToken = clarificationToken(second.session.history[0]);
    expect(secondToken).not.toBe(firstToken);
    await expect(engine.ask(soup, second.session, '重复提交', undefined, firstToken)).rejects.toThrow('已更新');
    await expect(engine.ask(soup, second.session, '广场那一刻', undefined, secondToken)).rejects.toThrow('连接中断');
    const answered = await engine.ask(soup, second.session, '广场上的结局', undefined, secondToken);
    const [entry] = answered.session.history;
    expect(answered.session.history).toHaveLength(1);
    expect(entry).toMatchObject({ id: ask.session.history[0].id, question: '他死了吗？', verdict: 'yes',
      clarifications: [{ prompt: CLARIFICATION_PROMPTS.person, answer: '黄字。' }, { prompt: CLARIFICATION_PROMPTS.time, answer: '广场上的结局' }] });
    const req = complete.mock.calls.at(-1)![0];
    expect(req.system).toContain('{amber:');
    expect(req.system).toContain(soup.role_refs!.amber);
    expect(req.messages[0].content).toContain('他死了吗？');
    expect(req.messages[0].content).toContain('黄字。');
    expect(req.messages[0].content).toContain('广场上的结局');
    expect(req.messages[0].content).not.toContain('私密信息');
    const independent = await engine.ask(soup, second.session, '蓝字死了吗？', undefined, null);
    expect(independent.session.history).toHaveLength(2);
    expect(independent.session.history[1].question).toBe('蓝字死了吗？');
    store.saveSession(answered.session);
    expect((await store.getCatalog()).cases.find(c => c.id === soup.id)?.localQuestionCount).toBe(1);
  });

  it('keeps a solved game at 100% while players ask follow-ups before revealing', async () => {
    const store = new CaseStore({ localDistDir: judgeDist, disableRemote: true, dataDir: judgeDist });
    const soup = (await store.getCaseById('club-1-2-little-black'))!;
    const complete = vi.fn<LlmClient['complete']>()
      .mockResolvedValueOnce(JSON.stringify({ verdict: 'key', newly_unlocked_fact_ids: ['f1'], auto_solved: true }))
      .mockResolvedValueOnce(JSON.stringify({ verdict: 'irrelevant', newly_unlocked_fact_ids: [], auto_solved: false }));
    const engine = new HostEngine({ mode: 'dsh-llm', complete });
    const solved = await engine.ask(soup, store.createInitialSession(soup), '我还原得对吗？');
    const next = await engine.ask(soup, solved.session, '那天他带了硬币吗？');
    expect(next.turn.reply).toBe('无关');
    expect(next.session.status).toBe('solved');
    expect(next.session.progress).toBe(100);
    expect(next.session.revealData).toBeUndefined();
  });

  it.each([
    '不一定，可能有关。',
    '{"verdict":"clarify","clarification_kind":"person","newly_unlocked_fact_ids":["f1"],"auto_solved":false}',
    '{"verdict":"clarify","clarification_kind":"time","newly_unlocked_fact_ids":[],"auto_solved":true}',
    '{"verdict":"clarify","clarification_kind":"invented","newly_unlocked_fact_ids":[],"auto_solved":false}',
    '{"verdict":"unknown","reply":"不一定","newly_unlocked_fact_ids":[],"auto_solved":false}',
    '{"verdict":"no","reply":"不是","newly_unlocked_fact_ids":["f1"],"auto_solved":false}',
    '{"verdict":"yes","reply":"是","newly_unlocked_fact_ids":[],"auto_solved":"false"}',
    '{"verdict":"key","reply":"是","newly_unlocked_fact_ids":["unknown"],"auto_solved":false}',
  ])('rejects unusable model output instead of guessing a verdict: %s', async raw => {
    const store = new CaseStore({ localDistDir: judgeDist, disableRemote: true, dataDir: judgeDist });
    const soup = (await store.getCaseById('club-1-2-little-black'))!;
    const engine = new HostEngine({ mode: 'dsh-llm', complete: async () => raw });
    await expect(engine.evaluateQuestion(soup, [], new Set(), '是因为下雨吗？')).rejects.toThrow(ModelCallError);
  });

  it('runs PlaytestEngine dual-role blind test and validates draft YAML', async () => {
    const offlineLlm: LlmClient = {
      mode: 'offline-fallback',
      async complete() {
        throw new Error('NO_LLM_AVAILABLE');
      },
    };
    const pt = new PlaytestEngine(offlineLlm);
    const assisted = await pt.assistDraft('一个人半夜听到敲门声却没人', 'OneFav');
    expect(validateYamlDraft(assisted.yaml).ok).toBe(true);

    await expect(pt.runPlaytest(assisted.yaml, 4)).rejects.toThrow(ModelCallError);
    const online = new PlaytestEngine({
      mode: 'dsh-llm',
      async complete({ system }) {
        if (system.includes('完整汤底')) {
          return JSON.stringify({ verdict: 'yes', reply: '是。', newly_unlocked_fact_ids: [], auto_solved: false });
        }
        return '线索跟时间有关吗？';
      },
    });
    const report = await online.runPlaytest(assisted.yaml, 4);
    expect(report.roundsPlayed).toBeGreaterThan(0);
    expect(report.transcript.length).toBe(report.roundsPlayed);
    expect(report.summary.length).toBeGreaterThan(5);
  });
});

describe('DSH model stream', () => {
  it.each(['error', 'aborted', 'max-tokens', 'missing-finish'])('rejects a %s stream even after plausible text', async kind => {
    const llm = createDshLlmClient({
      agentDefaultModel: { currentSelection: () => ({ provider: 'test', model: 'test-model' }) },
      llm: {
        async *stream() {
          yield { type: 'text-delta', text: '{"verdict":"yes"}' };
          if (kind !== 'missing-finish') yield { type: 'finish', reason: { kind } };
        },
      },
    });
    await expect(llm.complete({ system: '主持', messages: [{ role: 'user', content: '有关吗？' }] }))
      .rejects.toThrow(ModelCallError);
  });
});

describe('HTTP API Router (/api/turtle-soup/*)', () => {
  it('serves health, catalog, start, ask, hint, reveal and author endpoints', async () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ts-http-'));
    buildIndex({ outDir: tmpDist });

    const store = new CaseStore({
      localDistDir: tmpDist,
      dataDir: path.join(tmpDist, 'data'),
      disableRemote: true,
    });
    const complete = vi.fn<LlmClient['complete']>();
    const handler = createTurtleSoupHandler({ store, llm: { mode: 'dsh-llm', complete } });

    const callApi = async (method: string, url: string, body?: unknown) => {
      const payload = body !== undefined ? JSON.stringify(body) : '';
      const req = Readable.from(payload ? [Buffer.from(payload)] : []) as unknown as IncomingMessage;
      req.method = method;
      req.url = url;
      let statusCode = 200;
      let rawBody = '';
      const res = {
        writeHead(code: number) {
          statusCode = code;
          return this;
        },
        end(chunk?: string | Buffer) {
          if (chunk) rawBody += chunk.toString();
        },
      } as unknown as ServerResponse;
      await handler(req, res);
      return { status: statusCode, json: JSON.parse(rawBody) };
    };

    const health = await callApi('GET', '/api/turtle-soup/health');
    expect(health.status).toBe(200);
    expect(health.json.ok).toBe(true);
    expect(health.json.caseCount).toBeGreaterThanOrEqual(6);

    const cat = await callApi('GET', '/api/turtle-soup/catalog?size=quick');
    expect(cat.json.cases.map((item: { id: string }) => item.id)).toContain('club-1-2-little-black');

    const start = await callApi('POST', '/api/turtle-soup/session/start', {
      caseId: 'club-1-2-little-black',
    });
    expect(start.json.session.caseId).toBe('club-1-2-little-black');

    const savedAtStart = store.getSession('club-1-2-little-black');
    complete.mockRejectedValueOnce(new ModelCallError('主持模型无法认证，请检查模型凭据后重试。', 503));
    const failed = await callApi('POST', '/api/turtle-soup/session/ask', {
      caseId: 'club-1-2-little-black', question: '徒弟拿错东西了吗？',
    });
    expect(failed.status).toBe(503);
    expect(failed.json.turn).toBeUndefined();
    expect(store.getSession('club-1-2-little-black')).toEqual(savedAtStart);
    complete.mockResolvedValueOnce(JSON.stringify({
      verdict: 'key', reply: '是，他拿错了。', newly_unlocked_fact_ids: ['f1'], auto_solved: false,
    }));
    const ask = await callApi('POST', '/api/turtle-soup/session/ask', {
      caseId: 'club-1-2-little-black',
      question: '他把墨水当成黑狗血了吗？',
    });
    expect(ask.json.session.progress).toBeGreaterThan(0);

    expect(ask.json.turn.reply).toBe('是');
    expect(ask.json.newlyUnlockedFacts).toEqual([]);
    expect(ask.json.session.unlockedFacts).toEqual([]);
    expect(ask.json.session.usedHints).toEqual([]);
    expect(ask.json.session.revealData).toBeUndefined();

    // Simulate resuming a session saved before verdict-only replies.
    const saved = store.getSession('club-1-2-little-black')!;
    saved.history[0].reply = '提示：下一步看看他手里拿的东西。';
    store.saveSession(saved);
    const resume = await callApi('POST', '/api/turtle-soup/session/start', { caseId: saved.caseId });
    const list = await callApi('GET', '/api/turtle-soup/sessions');
    for (const session of [resume.json.session, list.json.sessions[0]]) {
      expect(session.history[0].reply).toBe('是');
      expect(session.unlockedFacts).toEqual([]);
      expect(session.hostOpening).toBeUndefined();
      expect(session.progress).toBe(saved.progress);
    }
    const hint = await callApi('POST', '/api/turtle-soup/session/hint', { caseId: saved.caseId });
    expect(hint.json.session.usedHints).toEqual([hint.json.hint]);
    expect(hint.json.session.unlockedFacts).toEqual([]);
    expect(hint.json.session.history[0].reply).toBe('是');
    const rev = await callApi('POST', '/api/turtle-soup/session/reveal', {
      caseId: 'club-1-2-little-black',
    });
    expect(rev.json.reveal.bottom).toContain('墨水');
    expect(rev.json.session.unlockedFacts).toEqual(saved.unlockedFacts);

    const caseId = 'club-1-1-birthday-notebook';
    const postAsk = (question: string, replyTo?: string | null) =>
      callApi('POST', '/api/turtle-soup/session/ask', { caseId, question, replyTo });
    complete.mockResolvedValueOnce(JSON.stringify({
      verdict: 'clarify', clarification_kind: 'outcome', newly_unlocked_fact_ids: [], auto_solved: false,
    }));
    const pending = await postAsk('黄字本来应该死了吗？');
    expect(pending.status).toBe(200);
    expect(pending.json.turn.reply).toBe(CLARIFICATION_PROMPTS.outcome);
    expect(pending.json.session.role_refs).toBeUndefined();
    const resumed = await callApi('POST', '/api/turtle-soup/session/start', { caseId });
    expect(resumed.json.session.history).toEqual(pending.json.session.history);
    const token = clarificationToken(resumed.json.session.history[0]);
    complete.mockResolvedValueOnce(JSON.stringify({ verdict: 'yes', newly_unlocked_fact_ids: [], auto_solved: false }));
    const resolved = await postAsk('实际结局。', token);
    expect(resolved.json.session.history).toHaveLength(1);
    expect(resolved.json.session.history[0].reply).toBe('是');
    expect((await postAsk('重复补充。', token)).status).toBe(409);
    const catalog = await callApi('GET', '/api/turtle-soup/catalog');
    expect(catalog.json.cases.find((item: { id: string }) => item.id === caseId).localQuestionCount).toBe(1);
  });
});
