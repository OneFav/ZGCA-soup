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

interface DshStreamChunk {
  type?: string;
  text?: string;
  delta?: string;
  content?: string;
  finish?: { kind?: string; failure?: { message?: string } };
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
    if (!llm) throw new Error('DSH LLM service is not mounted');
    const route = await resolveRoute();
    if (!route) throw new Error('No default DSH model route available');

    const dshMessages = req.messages.map((m) =>
      m.role === 'user'
        ? {
            role: 'user',
            content: [{ type: 'text', text: m.content }],
            source: { kind: 'dsh-turtle-soup' },
          }
        : {
            role: 'assistant',
            content: [{ type: 'text', text: m.content }],
          },
    );

    const streamIter = llm.prepareCall
      ? await (async () => {
          const call = await llm.prepareCall!(
            {
              provider: route.provider,
              model: route.model,
              maxTokens: req.maxTokens ?? 220,
            },
            req.signal,
          );
          return call.stream({
            ...call.config,
            messages: dshMessages,
            system: req.system,
            purpose: 'turtle-soup',
            signal: req.signal,
          });
        })()
      : llm.stream!({
          provider: route.provider,
          model: route.model,
          maxTokens: req.maxTokens ?? 220,
          messages: dshMessages,
          system: req.system,
          purpose: 'turtle-soup',
          signal: req.signal,
        });

    let output = '';
    for await (const chunk of streamIter) {
      if (chunk.type === 'text-delta' || chunk.type === 'text') {
        output += chunk.delta ?? chunk.text ?? chunk.content ?? '';
      } else if (typeof chunk.delta === 'string' && (!chunk.type || chunk.type.includes('text'))) {
        output += chunk.delta;
      } else if (typeof chunk.text === 'string' && (!chunk.type || chunk.type.includes('text'))) {
        output += chunk.text;
      } else if (chunk.finish?.kind === 'error' || chunk.finish?.kind === 'aborted') {
        throw new Error(chunk.finish.failure?.message ?? 'DSH LLM stream failed');
      }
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
      throw new Error(`LLM HTTP ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return (data.choices?.[0]?.message?.content ?? '').trim();
  };

  const hasDsh = Boolean(getLlm());
  const hasHttp = Boolean(
    overrides?.apiKey || process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY,
  );

  return {
    mode: hasDsh ? 'dsh-llm' : hasHttp ? 'http-api' : 'offline-fallback',
    async complete(req: LlmCompleteRequest): Promise<string> {
      if (getLlm()) {
        try {
          return await callViaDsh(req);
        } catch (err) {
          if (hasHttp) return callViaHttp(req);
          throw err;
        }
      }
      if (hasHttp) {
        return callViaHttp(req);
      }
      throw new Error('NO_LLM_AVAILABLE');
    },
  };
}
