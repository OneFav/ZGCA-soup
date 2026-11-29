import type { IncomingMessage, ServerResponse } from 'node:http';
import { CaseStore } from './case-store.js';
import { GitHubCommunityService, validateYamlDraft } from './github-pr.js';
import { HostEngine, StaleQuestionError } from './host-engine.js';
import { createDshLlmClient, ModelCallError, type LlmClient } from './llm-adapter.js';
import { PlaytestEngine } from './playtest-engine.js';
import { playerReply, type ReactionSubmitRequest, type SoupSessionState, type SubmitPrRequest } from './types.js';

export * from './types.js';
export * from './markup-parser.js';
export { CaseStore } from './case-store.js';
export { HostEngine } from './host-engine.js';
export { PlaytestEngine } from './playtest-engine.js';
export { GitHubCommunityService, validateYamlDraft } from './github-pr.js';

export interface TurtleSoupPluginConfig {
  remoteBaseUrl?: string;
  githubOwner?: string;
  githubRepo?: string;
  dataDir?: string;
  disableRemote?: boolean;
  provider?: string;
  model?: string;
}

interface WebServerLike {
  register(route: {
    kind: 'exact' | 'prefix';
    path: string;
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
  }): () => void;
}

interface CordisContextLike {
  webServer?: WebServerLike;
  llm?: unknown;
  agentDefaultModel?: unknown;
  get?: (name: string) => unknown;
  inject?: (deps: string[], callback: (ctx: CordisContextLike) => void) => void;
  effect?: (callback: () => (() => void) | void, label?: string) => void;
}

function playerSession(session: SoupSessionState): SoupSessionState {
  return {
    ...session,
    hostOpening: session.revealData ? session.hostOpening : undefined,
    unlockedFacts: session.revealData ? session.unlockedFacts : [],
    history: session.history.map(entry => ({ ...entry, reply: playerReply(entry) })),
  };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 1024 * 1024) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

export function createTurtleSoupHandler(options?: {
  store?: CaseStore;
  llm?: LlmClient;
  github?: GitHubCommunityService;
}) {
  const store = options?.store ?? new CaseStore();
  const llm = options?.llm ?? createDshLlmClient();
  const host = new HostEngine(llm);
  const playtest = new PlaytestEngine(llm);
  const github = options?.github ?? new GitHubCommunityService();

  return async function handleTurtleSoupRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();
    const urlObj = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = urlObj.pathname.replace(/\/+$/, '');
    const subPath = pathname.startsWith('/api/turtle-soup')
      ? pathname.slice('/api/turtle-soup'.length) || '/'
      : pathname;

    try {
      // GET /api/turtle-soup/health
      if (method === 'GET' && subPath === '/health') {
        const { localSummary } = await store.getCatalog();
        return sendJson(res, 200, {
          ok: true,
          llmMode: llm.mode,
          judgeMode: 'model-only',
          caseCount: localSummary.total,
        });
      }

      // GET /api/turtle-soup/catalog
      if (method === 'GET' && subPath === '/catalog') {
        const size = urlObj.searchParams.get('size') ?? undefined;
        const category = urlObj.searchParams.get('category') ?? undefined;
        const unplayedOnly = urlObj.searchParams.get('unplayedOnly') === 'true';
        const sort = (urlObj.searchParams.get('sort') ?? 'default') as
          | 'hot'
          | 'brainburn'
          | 'newest'
          | 'default';
        const refresh = urlObj.searchParams.get('refresh') === 'true';

        const catalog = await store.getCatalog({ size, category, unplayedOnly, sort, refresh });
        return sendJson(res, 200, catalog);
      }

      // GET /api/turtle-soup/sessions
      if (method === 'GET' && subPath === '/sessions') {
        return sendJson(res, 200, { sessions: store.listSessions().map(playerSession) });
      }

      // POST /api/turtle-soup/session/start
      if (method === 'POST' && subPath === '/session/start') {
        const body = await readJsonBody<{
          caseId?: string;
          random?: boolean;
          size?: string;
          excludeCaseId?: string;
          reset?: boolean;
        }>(req);

        const soup = body.caseId && !body.random
          ? await store.getCaseById(body.caseId)
          : await store.pickRandomCase({
              size: body.size,
              excludeCaseId: body.excludeCaseId,
              preferUnplayed: true,
            });

        if (!soup) {
          return sendJson(res, 404, { error: '未找到可用的海龟汤案例' });
        }

        if (body.reset) {
          store.resetSession(soup.id);
        }

        const existing = store.getSession(soup.id);
        const session = existing ?? store.createInitialSession(soup);
        return sendJson(res, 200, { session: playerSession(session) });
      }

      // POST /api/turtle-soup/session/ask
      if (method === 'POST' && subPath === '/session/ask') {
        const body = await readJsonBody<{ caseId?: string; question?: string; replyTo?: string | null }>(req);
        if (!body.caseId || !body.question?.trim()) {
          return sendJson(res, 400, { error: '请提供 caseId 和非空 question' });
        }

        const soup = await store.getCaseById(body.caseId);
        if (!soup) return sendJson(res, 404, { error: '案例不存在' });

        const current = store.getSession(soup.id) ?? store.createInitialSession(soup);
        if (body.replyTo != null && typeof body.replyTo !== 'string') {
          return sendJson(res, 400, { error: '追问标识无效' });
        }
        const result = await host.ask(soup, current, body.question.trim(), undefined, body.replyTo);
        if (store.getSession(soup.id) !== current) throw new StaleQuestionError('对局已更新，请从题库重新进入本题后再试。');
        store.saveSession(result.session);
        return sendJson(res, 200, { turn: result.turn, newlyUnlockedFacts: [], session: playerSession(result.session) });
      }

      // POST /api/turtle-soup/session/hint
      if (method === 'POST' && subPath === '/session/hint') {
        const body = await readJsonBody<{ caseId?: string }>(req);
        if (!body.caseId) return sendJson(res, 400, { error: '缺少 caseId' });

        const soup = await store.getCaseById(body.caseId);
        if (!soup) return sendJson(res, 404, { error: '案例不存在' });

        const current = store.getSession(soup.id) ?? store.createInitialSession(soup);
        const result = await host.getHint(soup, current);
        if (store.getSession(soup.id) !== current) throw new StaleQuestionError('对局已更新，请从题库重新进入本题后再试。');
        store.saveSession(result.session);
        return sendJson(res, 200, { ...result, session: playerSession(result.session) });
      }

      // POST /api/turtle-soup/session/reveal
      if (method === 'POST' && subPath === '/session/reveal') {
        const body = await readJsonBody<{ caseId?: string }>(req);
        if (!body.caseId) return sendJson(res, 400, { error: '缺少 caseId' });

        const soup = await store.getCaseById(body.caseId);
        if (!soup) return sendJson(res, 404, { error: '案例不存在' });

        const current = store.getSession(soup.id) ?? store.createInitialSession(soup);
        const result = await host.reveal(soup, current);
        if (store.getSession(soup.id) !== current) throw new StaleQuestionError('对局已更新，请从题库重新进入本题后再试。');
        store.saveSession(result.session);
        return sendJson(res, 200, { ...result, session: playerSession(result.session) });
      }

      // POST /api/turtle-soup/reaction
      if (method === 'POST' && subPath === '/reaction') {
        const body = await readJsonBody<ReactionSubmitRequest>(req);
        if (!body.caseId || !body.reaction) {
          return sendJson(res, 400, { error: '缺少 caseId 或 reaction' });
        }
        const soup = await store.getCaseById(body.caseId);
        if (!soup) return sendJson(res, 404, { error: '案例不存在' });

        if (soup.discussion_number && (body.githubToken || process.env.GITHUB_TOKEN)) {
          try {
            await github.addDiscussionReaction({
              discussionNumber: soup.discussion_number,
              reaction: body.reaction,
              githubToken: body.githubToken,
            });
            return sendJson(res, 200, { ok: true, syncedToGitHub: true });
          } catch (err) {
            return sendJson(res, 200, {
              ok: true,
              syncedToGitHub: false,
              message: err instanceof Error ? err.message : String(err),
            });
          }
        }
        return sendJson(res, 200, {
          ok: true,
          syncedToGitHub: false,
          message: '已记录本地表情反馈（绑定 GitHub Token 且案例关联 Discussion 后可同步至社区）',
        });
      }

      // POST /api/turtle-soup/author/validate
      if (method === 'POST' && subPath === '/author/validate') {
        const body = await readJsonBody<{ yaml?: string }>(req);
        if (!body.yaml) return sendJson(res, 400, { error: '缺少 yaml 内容' });
        return sendJson(res, 200, validateYamlDraft(body.yaml));
      }

      // POST /api/turtle-soup/author/assist
      if (method === 'POST' && subPath === '/author/assist') {
        const body = await readJsonBody<{ idea?: string; author?: string }>(req);
        if (!body.idea?.trim()) return sendJson(res, 400, { error: '请先输入灵感或草稿' });
        const result = await playtest.assistDraft(body.idea.trim(), body.author || 'OneFav');
        return sendJson(res, 200, result);
      }

      // POST /api/turtle-soup/author/playtest
      if (method === 'POST' && subPath === '/author/playtest') {
        const body = await readJsonBody<{ yaml?: string; maxRounds?: number }>(req);
        if (!body.yaml?.trim()) return sendJson(res, 400, { error: '请提供待试玩的 YAML' });
        const report = await playtest.runPlaytest(body.yaml, body.maxRounds ?? 8);
        return sendJson(res, 200, { report });
      }

      // POST /api/turtle-soup/author/submit-pr
      if (method === 'POST' && subPath === '/author/submit-pr') {
        const body = await readJsonBody<SubmitPrRequest>(req);
        if (!body.yaml?.trim()) return sendJson(res, 400, { error: '请提供投稿 YAML' });
        const result = await github.submitCasePr(body);
        return sendJson(res, 200, result);
      }

      return sendJson(res, 404, { error: `Unknown endpoint: ${method} ${subPath}` });
    } catch (err) {
      if (err instanceof StaleQuestionError) return sendJson(res, 409, { error: err.message });
      return sendJson(res, err instanceof ModelCallError ? err.status : 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

export const name = 'dsh-turtle-soup';
export const inject = ['webServer', 'llm', 'agentDefaultModel'];

/**
 * Cordis host plugin entrypoint for DeepSeek Harness (`dsh`).
 * Mounts `/api/turtle-soup/*` onto DSH's WebServer and reuses the default LLM provider.
 */
export function apply(ctx: CordisContextLike, config: TurtleSoupPluginConfig = {}): void {
  const store = new CaseStore({
    remoteBaseUrl: config.remoteBaseUrl,
    dataDir: config.dataDir,
    disableRemote: config.disableRemote,
  });
  const llm = createDshLlmClient(ctx as never, {
    provider: config.provider,
    model: config.model,
  });
  const github = new GitHubCommunityService({
    owner: config.githubOwner ?? 'OneFav',
    repo: config.githubRepo ?? 'ZGCA-soup',
  });
  const handler = createTurtleSoupHandler({ store, llm, github });

  const registerRoute = (target: CordisContextLike) => {
    if (!target.webServer) return;
    const dispose = target.webServer.register({
      kind: 'prefix',
      path: '/api/turtle-soup',
      handler,
    });
    target.effect?.(() => dispose, 'dsh-turtle-soup: web route');
  };

  if (ctx.inject) {
    ctx.inject(['webServer'], registerRoute);
  } else if (ctx.webServer) {
    registerRoute(ctx);
  }
}

export default { name, inject, apply };
