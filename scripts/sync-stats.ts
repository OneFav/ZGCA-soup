import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CaseStatsEntry, CaseStatsMap } from '../plugin/src/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

interface GraphQLDiscussionNode {
  number: number;
  title: string;
  url: string;
  body: string;
  comments: { totalCount: number };
  reactionGroups: Array<{
    content: string;
    reactors: { totalCount: number };
  }>;
}

/**
 * Sync community heat stats from GitHub Discussions into dist/stats.json
 * and dist/discussions.json. Designed to run in GitHub Actions (sync-stats.yml)
 * or locally with GITHUB_TOKEN + GITHUB_REPOSITORY.
 */
export async function syncStatsFromGitHub(options: {
  owner: string;
  repo: string;
  token: string;
  outDir?: string;
}): Promise<CaseStatsMap> {
  const { owner, repo, token } = options;
  const outDir = options.outDir ?? DIST_DIR;
  fs.mkdirSync(outDir, { recursive: true });

  const query = `
    query($owner: String!, $repo: String!, $cursor: String) {
      repository(owner: $owner, name: $repo) {
        discussions(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            number
            title
            url
            body
            comments { totalCount }
            reactionGroups {
              content
              reactors { totalCount }
            }
          }
        }
      }
    }
  `;

  const allNodes: GraphQLDiscussionNode[] = [];
  let cursor: string | null = null;
  let hasNext = true;

  while (hasNext) {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'dsh-turtle-soup-sync',
      },
      body: JSON.stringify({ query, variables: { owner, repo, cursor } }),
    });

    if (!res.ok) {
      throw new Error(`GitHub GraphQL error ${res.status}: ${await res.text()}`);
    }

    const json = (await res.json()) as {
      data?: {
        repository?: {
          discussions?: {
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
            nodes: GraphQLDiscussionNode[];
          };
        };
      };
      errors?: Array<{ message: string }>;
    };

    if (json.errors?.length) {
      throw new Error(`GitHub GraphQL errors: ${json.errors.map((e) => e.message).join('; ')}`);
    }

    const page = json.data?.repository?.discussions;
    if (!page) break;
    allNodes.push(...page.nodes);
    hasNext = page.pageInfo.hasNextPage;
    cursor = page.pageInfo.endCursor;
  }

  const stats: Record<string, CaseStatsEntry> = {};
  const discussionsMap: Record<string, { url: string; number: number }> = {};

  for (const node of allNodes) {
    // Match hidden marker `<!-- case-id: xxx -->` or `[case-id]` in title
    const bodyMatch = node.body.match(/<!--\s*case-id:\s*([a-z0-9-]+)\s*-->/i);
    const titleMatch = node.title.match(/\[([a-z0-9-]+)\]/i);
    const caseId = bodyMatch?.[1] ?? titleMatch?.[1];
    if (!caseId) continue;

    const countOf = (key: string) =>
      node.reactionGroups.find((g) => g.content === key)?.reactors.totalCount ?? 0;

    const likes = countOf('THUMBS_UP');
    const mindblown = countOf('HOORAY');
    const brainburn = countOf('ROCKET');
    const comments = node.comments.totalCount;
    const hotScore = likes * 2 + mindblown * 3 + brainburn * 3 + comments * 4;

    stats[caseId] = {
      likes,
      mindblown,
      brainburn,
      comments,
      hotScore,
      discussionUrl: node.url,
      discussionNumber: node.number,
    };
    discussionsMap[caseId] = { url: node.url, number: node.number };
  }

  const payload: CaseStatsMap = {
    updatedAt: new Date().toISOString(),
    cases: stats,
  };

  fs.writeFileSync(path.join(outDir, 'stats.json'), JSON.stringify(payload, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(outDir, 'discussions.json'),
    JSON.stringify(discussionsMap, null, 2),
    'utf8',
  );

  return payload;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const token = process.env.GITHUB_TOKEN;
  const repoFull = process.env.GITHUB_REPOSITORY ?? 'OneFav/dsh-turtle-soup';
  const [owner, repo] = repoFull.split('/');
  if (!token) {
    console.error('Missing GITHUB_TOKEN environment variable.');
    process.exit(1);
  }
  const result = await syncStatsFromGitHub({ owner, repo, token });
  console.log(`📊 已同步 ${Object.keys(result.cases).length} 个案例的 Discussions 热度数据。`);
}
