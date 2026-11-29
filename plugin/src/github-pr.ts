import yaml from 'js-yaml';
import { containsRawHtml, parseSurfaceMarkup } from './markup-parser.js';
import { ROLE_LABELS } from './types.js';
import type {
  CaseSize,
  RawTurtleSoupCase,
  SubmitPrRequest,
  SubmitPrResult,
} from './types.js';

const SIZE_FACT_BOUNDS: Record<CaseSize, { min: number; max: number }> = {
  quick: { min: 1, max: 3 },
  standard: { min: 2, max: 5 },
  deep: { min: 3, max: 8 },
};

export interface DraftValidationResult {
  ok: boolean;
  errors: string[];
  parsed?: RawTurtleSoupCase;
}

export function validateYamlDraft(yamlStr: string): DraftValidationResult {
  const errors: string[] = [];
  let parsed: RawTurtleSoupCase;
  try {
    const loaded = yaml.load(yamlStr);
    if (!loaded || typeof loaded !== 'object') {
      return { ok: false, errors: ['YAML 必须是一个对象结构'] };
    }
    parsed = loaded as RawTurtleSoupCase;
  } catch (err) {
    return {
      ok: false,
      errors: [`YAML 语法错误: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  if (!parsed.id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(parsed.id)) {
    errors.push('id 必填且必须为小写 kebab-case（如 club-1-2-little-black）');
  }
  if (!parsed.title || parsed.title.trim().length < 2 || parsed.title.trim().length > 30) {
    errors.push('title 必填，长度需在 2~30 字之间');
  }
  if (!parsed.author || parsed.author.trim().length < 1) {
    errors.push('author 必填（请填写 GitHub 用户名）');
  }
  if (!['quick', 'standard', 'deep'].includes(parsed.size)) {
    errors.push('size 必须为 quick / standard / deep 之一');
  }
  if (!['清汤', '红汤', '黑汤', '变格', '脑洞'].includes(parsed.category)) {
    errors.push('category 必须为 清汤 / 红汤 / 黑汤 / 变格 / 脑洞 之一');
  }
  if (!Number.isInteger(parsed.difficulty) || parsed.difficulty < 1 || parsed.difficulty > 5) {
    errors.push('difficulty 必须为 1~5 的整数');
  }
  if (!parsed.surface || parsed.surface.trim().length < 10) {
    errors.push('surface 汤面至少需要 10 个字');
  } else {
    if (containsRawHtml(parsed.surface)) {
      errors.push('surface 中禁止原生 HTML，请改用安全 `{tag:内容}` 语法');
    }
    const markup = parseSurfaceMarkup(parsed.surface);
    for (const e of markup.errors) errors.push(`汤面样式错误: ${e.message}`);
  }
  if (parsed.role_refs !== undefined) {
    const refs = parsed.role_refs;
    if (!refs || typeof refs !== 'object' || Array.isArray(refs) || !Object.keys(refs).length ||
        Object.entries(refs).some(([key, role]) => !Object.hasOwn(ROLE_LABELS, key) ||
          typeof role !== 'string' || !role.trim() || role.length > 240)) {
      errors.push('role_refs 需要使用 narrator 或字体颜色标签，并填写相应人物。');
    }
  }
  if (!parsed.bottom || parsed.bottom.trim().length < 10) {
    errors.push('bottom 汤底至少需要 10 个字');
  }
  if (!Array.isArray(parsed.key_facts) || parsed.key_facts.length === 0) {
    errors.push('key_facts 至少需要 1 条核心真相节点');
  } else if (['quick', 'standard', 'deep'].includes(parsed.size)) {
    const b = SIZE_FACT_BOUNDS[parsed.size];
    if (parsed.key_facts.length < b.min || parsed.key_facts.length > b.max) {
      errors.push(`size="${parsed.size}" 要求 key_facts 为 ${b.min}~${b.max} 条`);
    }
  }

  return { ok: errors.length === 0, errors, parsed };
}

export class GitHubCommunityService {
  private readonly upstreamOwner: string;
  private readonly upstreamRepo: string;
  private readonly defaultBranch: string;

  constructor(options?: { owner?: string; repo?: string; defaultBranch?: string }) {
    this.upstreamOwner = options?.owner ?? 'OneFav';
    this.upstreamRepo = options?.repo ?? 'ZGCA-soup';
    this.defaultBranch = options?.defaultBranch ?? 'main';
  }

  private resolveToken(explicitToken?: string): string {
    const token = (explicitToken || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
    if (!token) {
      throw new Error('未配置 GitHub Token。请在创作面板填入具备 repo/public_repo 权限的 Personal Access Token，或设置环境变量 GITHUB_TOKEN。');
    }
    return token;
  }

  private async ghRest<T>(
    endpoint: string,
    token: string,
    init?: RequestInit,
  ): Promise<T> {
    const res = await fetch(`https://api.github.com${endpoint}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'dsh-turtle-soup-plugin',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`GitHub API ${res.status} (${endpoint}): ${text.slice(0, 260)}`);
    }
    return (await res.json()) as T;
  }

  async submitCasePr(req: SubmitPrRequest): Promise<SubmitPrResult> {
    const validation = validateYamlDraft(req.yaml);
    if (!validation.ok || !validation.parsed) {
      throw new Error(`投稿 YAML 未通过校验：\n${validation.errors.join('\n')}`);
    }

    const token = this.resolveToken(req.githubToken);
    const parsed = validation.parsed;
    const filePath = `cases/${parsed.size}/${parsed.id}.yaml`;
    const branchName = `soup/${parsed.id}-${Date.now().toString(36)}`;

    // 1. Identify current GitHub user
    const me = await this.ghRest<{ login: string }>('/user', token);
    const isOwner = me.login.toLowerCase() === this.upstreamOwner.toLowerCase();

    // 2. Fork if not upstream owner
    let targetOwner = this.upstreamOwner;
    if (!isOwner) {
      const fork = await this.ghRest<{ owner: { login: string } }>(
        `/repos/${this.upstreamOwner}/${this.upstreamRepo}/forks`,
        token,
        { method: 'POST' },
      );
      targetOwner = fork.owner.login;
    }

    // 3. Get upstream default branch SHA
    const baseRef = await this.ghRest<{ object: { sha: string } }>(
      `/repos/${this.upstreamOwner}/${this.upstreamRepo}/git/ref/heads/${this.defaultBranch}`,
      token,
    );

    // 4. Create branch on targetOwner repo
    await this.ghRest(`/repos/${targetOwner}/${this.upstreamRepo}/git/refs`, token, {
      method: 'POST',
      body: JSON.stringify({
        ref: `refs/heads/${branchName}`,
        sha: baseRef.object.sha,
      }),
    });

    // 5. Commit YAML file to branch
    const contentBase64 = Buffer.from(req.yaml, 'utf8').toString('base64');
    await this.ghRest(
      `/repos/${targetOwner}/${this.upstreamRepo}/contents/${filePath}`,
      token,
      {
        method: 'PUT',
        body: JSON.stringify({
          message: `feat(cases): add turtle soup "${parsed.title}" (${parsed.id})`,
          content: contentBase64,
          branch: branchName,
        }),
      },
    );

    // 6. Open Pull Request against upstream
    const pr = await this.ghRest<{ html_url: string; number: number }>(
      `/repos/${this.upstreamOwner}/${this.upstreamRepo}/pulls`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({
          title: req.prTitle?.trim() || `🥣 投稿海龟汤：《${parsed.title}》(${parsed.size})`,
          head: isOwner ? branchName : `${targetOwner}:${branchName}`,
          base: this.defaultBranch,
          body:
            req.prBody?.trim() ||
            [
              `通过 **DSH 海龟汤插件** 一键投稿。`,
              '',
              `- 案例 ID：\`${parsed.id}\``,
              `- 规模：\`${parsed.size}\` | 分类：${parsed.category} | 难度：${'★'.repeat(parsed.difficulty)}`,
              `- 作者：@${parsed.author}`,
            ].join('\n'),
        }),
      },
    );

    return {
      prUrl: pr.html_url,
      prNumber: pr.number,
      branch: branchName,
      filePath,
    };
  }

  async addDiscussionReaction(options: {
    discussionNumber: number;
    reaction: 'THUMBS_UP' | 'HOORAY' | 'ROCKET';
    githubToken?: string;
  }): Promise<{ ok: boolean }> {
    const token = this.resolveToken(options.githubToken);

    // Lookup Discussion Node ID
    const queryRes = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'dsh-turtle-soup-plugin',
      },
      body: JSON.stringify({
        query: `query($owner: String!, $repo: String!, $num: Int!) {
          repository(owner: $owner, name: $repo) {
            discussion(number: $num) { id }
          }
        }`,
        variables: {
          owner: this.upstreamOwner,
          repo: this.upstreamRepo,
          num: options.discussionNumber,
        },
      }),
    });

    if (!queryRes.ok) {
      throw new Error(`GitHub GraphQL lookup failed (${queryRes.status})`);
    }
    const queryJson = (await queryRes.json()) as {
      data?: { repository?: { discussion?: { id: string } } };
    };
    const subjectId = queryJson.data?.repository?.discussion?.id;
    if (!subjectId) {
      throw new Error(`未找到编号 #${options.discussionNumber} 的 Discussion`);
    }

    const mutateRes = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'dsh-turtle-soup-plugin',
      },
      body: JSON.stringify({
        query: `mutation($subjectId: ID!, $content: ReactionContent!) {
          addReaction(input: { subjectId: $subjectId, content: $content }) {
            reaction { content }
          }
        }`,
        variables: {
          subjectId,
          content: options.reaction,
        },
      }),
    });

    if (!mutateRes.ok) {
      throw new Error(`GitHub GraphQL addReaction failed (${mutateRes.status})`);
    }
    return { ok: true };
  }
}
