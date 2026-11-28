export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LlmCompleteRequest {
  system: string;
  messages: LlmMessage[];
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export interface LlmClient {
  complete(req: LlmCompleteRequest): Promise<string>;
  readonly mode: 'dsh-llm' | 'http-api' | 'offline-fallback';
}

export class ModelCallError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

interface DshStreamChunk {
  type: string;
  text?: string;
  reason?: { kind: string; failure?: { code?: string; status?: number } };
}

function modelFailure(code?: string, status?: number): ModelCallError {
  if (code === 'MISSING_CREDENTIAL' || status === 401 || status === 403) {
    return new ModelCallError('主持模型无法认证，请检查模型凭据后重试。', 503);
  }
  if (code === 'NO_ADAPTER' || code === 'UNKNOWN_MODEL') {
    return new ModelCallError('主持模型尚不可用，请在 DSH 中确认所选模型后重试。', 503);
  }
  if (status === 429) {
    return new ModelCallError('主持模型请求过于频繁，请稍后重试。', 503);
  }
  return new ModelCallError('主持模型调用失败，请检查模型连接后重试。');
}

interface DshLlmServiceLike {
  listProviders?: () => Array<{ id: string }>;
  listModels?: (provider: string) => Promise<Array<{ id: string }>>;
  prepareCall?: (
    config: { provider: string; model: string; maxTokens?: number; reasoningEffort?: string },
    signal?: AbortSignal,
  ) => Promise<{
    config: Record<string, unknown>;
    stream: (options: Record<string, unknown>) => AsyncIterable<DshStreamChunk>;
  }>;
  stream?: (options: Record<string, unknown>) => AsyncIterable<DshStreamChunk>;
}

interface DshDefaultModelLike {
  currentSelection?: () => { provider: string; model: string; reasoningEffort?: string };
}

interface DshContextLike {
  llm?: DshLlmServiceLike;
  agentDefaultModel?: DshDefaultModelLike;
  get?: (name: string) => unknown;
}

/**
 * Create an LLM client that seamlessly reuses DSH's default model & token
 * without touching the main conversation context.
 * Falls back cleanly to DeepSeek/OpenAI-compatible env API if run standalone.
 */
export function createDshLlmClient(
  ctx?: DshContextLike,
  overrides?: {
    provider?: string;
    model?: string;
    apiBaseUrl?: string;
    apiKey?: string;
  },
): LlmClient {
  const getLlm = (): DshLlmServiceLike | undefined =>
    (ctx?.get ? (ctx.get('llm') as DshLlmServiceLike | undefined) : ctx?.llm);

  const getDefaultModel = (): DshDefaultModelLike | undefined =>
    (ctx?.get
      ? (ctx.get('agentDefaultModel') as DshDefaultModelLike | undefined)
      : ctx?.agentDefaultModel);

  const resolveRoute = async (): Promise<{
    provider: string;
    model: string;
    reasoningEffort?: string;
  } | null> => {
    if (overrides?.provider && overrides?.model) {
      return { provider: overrides.provider, model: overrides.model };
    }
    try {
      const sel = getDefaultModel()?.currentSelection?.();
      if (sel?.provider && sel?.model) return sel;
    } catch {
      // Ignore uninitialized default model
    }
    const llm = getLlm();
    if (llm?.listProviders) {
      const providers = llm.listProviders();
      if (providers.length > 0) {
        const provider = providers[0].id;
        const models = (await llm.listModels?.(provider)) ?? [];
        if (models.length > 0) {
          return { provider, model: models[0].id };
        }
      }
    }
    return null;
  };

  const callViaDsh = async (req: LlmCompleteRequest): Promise<string> => {
    const llm = getLlm();
    if (!llm) throw modelFailure('NO_ADAPTER');
    const route = await resolveRoute();
    if (!route) throw modelFailure('UNKNOWN_MODEL');

    const request = {
      messages: req.messages.map(m => ({
        role: m.role,
        content: [{ type: 'text', text: m.content }],
      })),
      system: req.system,
      purpose: 'turtle-soup',
      signal: req.signal,
    };
    const config = { ...route, maxTokens: req.maxTokens ?? 220 };
    const call = await llm.prepareCall?.(config, req.signal);
    const stream = call
      ? call.stream({ ...call.config, ...request })
      : llm.stream!({ ...config, ...request });

    let output = '';
    let finished = false;
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') output += chunk.text ?? '';
      if (chunk.type !== 'finish') continue;
      const reason = chunk.reason;
      if (reason?.kind === 'max-tokens') {
        throw new ModelCallError('主持模型的回答被截断，请重新提问。');
      }
      if (reason?.kind !== 'stop') {
        throw modelFailure(reason?.failure?.code, reason?.failure?.status);
      }
      finished = true;
    }
    if (!finished || !output.trim()) {
      throw new ModelCallError('主持模型未返回完整回答，请重试。');
    }
    return output.trim();
  };

  const callViaHttp = async (req: LlmCompleteRequest): Promise<string> => {
    const apiKey =
      overrides?.apiKey ?? process.env.DEEPSEEK_API_KEY ?? process.env.OPENAI_API_KEY ?? '';
    const baseUrl = (
      overrides?.apiBaseUrl ??
      process.env.DEEPSEEK_BASE_URL ??
      (process.env.DEEPSEEK_API_KEY ? 'https://api.deepseek.com/v1' : 'https://api.openai.com/v1')
    ).replace(/\/$/, '');
    const model = overrides?.model ?? process.env.TURTLE_SOUP_MODEL ?? 'deepseek-chat';

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: req.maxTokens ?? 220,
        temperature: req.temperature ?? 0.5,
        messages: [{ role: 'system', content: req.system }, ...req.messages],
      }),
      signal: req.signal,
    });
    if (!res.ok) {
      throw modelFailure(undefined, res.status);
    }
    const data = (await res.json()) as {
      choices?: Array<{ finish_reason?: string; message?: { content?: string } }>;
    };
    const choice = data.choices?.[0];
    if (choice?.finish_reason !== 'stop' || !choice.message?.content?.trim()) {
      throw new ModelCallError('主持模型未返回完整回答，请重试。');
    }
    return choice.message.content.trim();
  };

  const hasHttp = Boolean(
    overrides?.apiKey || process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY,
  );

  return {
    get mode(): LlmClient['mode'] {
      if (getLlm()) return 'dsh-llm';
      return hasHttp ? 'http-api' : 'offline-fallback';
    },
    async complete(req: LlmCompleteRequest): Promise<string> {
      if (getLlm()) {
        try {
          return await callViaDsh(req);
        } catch (err) {
          if (err instanceof ModelCallError) throw err;
          const failure = err as { code?: string; status?: number } | null;
          throw modelFailure(failure?.code, failure?.status);
        }
      }
      if (hasHttp) {
        return callViaHttp(req);
      }
      throw new ModelCallError('尚未连接主持模型，请配置可用模型后重试。', 503);
    },
  };
}
