import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { collectCaseFiles, validateAllCases } from './validate-cases.js';
import type {
  CaseIndexItem,
  CaseStatsMap,
  KeyFact,
  NormalizedTurtleSoupCase,
  RawTurtleSoupCase,
} from '../plugin/src/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const CASES_DIR = path.join(ROOT_DIR, 'cases');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DISCUSSIONS_MAP_PATH = path.join(DIST_DIR, 'discussions.json');

export interface DiscussionLinkInfo {
  url: string;
  number: number;
}

export function normalizeCase(
  raw: RawTurtleSoupCase,
  discussion?: DiscussionLinkInfo,
): NormalizedTurtleSoupCase {
  const count = raw.key_facts.length;
  const specifiedWeightSum = raw.key_facts.reduce((sum, f) => sum + (f.weight ?? 0), 0);
  const unspecifiedCount = raw.key_facts.filter((f) => f.weight === undefined).length;
  const remainingWeight = Math.max(100 - specifiedWeightSum, unspecifiedCount);

  const normalizedFacts: KeyFact[] = raw.key_facts.map((kf, idx) => ({
    id: kf.id ?? `f${idx + 1}`,
    fact: kf.fact.trim(),
    weight:
      kf.weight !== undefined
        ? kf.weight
        : Math.round((remainingWeight / Math.max(unspecifiedCount, 1)) * 10) / 10,
  }));

  // Normalize weights to sum cleanly to 100
  const totalWeight = normalizedFacts.reduce((acc, f) => acc + f.weight, 0);
  if (totalWeight > 0 && Math.abs(totalWeight - 100) > 0.5) {
    let running = 0;
    for (let i = 0; i < normalizedFacts.length; i++) {
      if (i === normalizedFacts.length - 1) {
        normalizedFacts[i].weight = Math.max(1, Math.round((100 - running) * 10) / 10);
      } else {
        const scaled = Math.max(1, Math.round((normalizedFacts[i].weight / totalWeight) * 1000) / 10);
        normalizedFacts[i].weight = scaled;
        running += scaled;
      }
    }
  }

  return {
    id: raw.id,
    title: raw.title.trim(),
    author: raw.author.trim(),
    size: raw.size,
    category: raw.category,
    difficulty: raw.difficulty,
    tags: raw.tags ?? [],
    content_warning: raw.content_warning ?? [],
    presentation: {
      theme: raw.presentation?.theme ?? 'classic',
      font: raw.presentation?.font ?? 'serif',
      accent: raw.presentation?.accent ?? 'amber',
    },
    surface: raw.surface.trim(),
    role_refs: raw.role_refs,
    bottom: raw.bottom.trim(),
    key_facts: normalizedFacts,
    misconceptions: raw.misconceptions ?? [],
    hints: raw.hints ?? [],
    host_opening: raw.host_opening?.trim(),
    discussion_url: discussion?.url,
    discussion_number: discussion?.number,
  };
}

export function buildIndex(options?: {
  discussions?: Record<string, DiscussionLinkInfo>;
  outDir?: string;
}): {
  indexItems: CaseIndexItem[];
  cases: NormalizedTurtleSoupCase[];
} {
  const validation = validateAllCases();
  if (!validation.ok) {
    const details = validation.issues.map((i) => `[${i.file}] ${i.message}`).join('\n');
    throw new Error(`案例校验未通过，无法构建索引：\n${details}`);
  }

  const outDir = options?.outDir ?? DIST_DIR;
  const outCasesDir = path.join(outDir, 'cases');
  fs.mkdirSync(outCasesDir, { recursive: true });

  let discussionMap: Record<string, DiscussionLinkInfo> = options?.discussions ?? {};
  if (!options?.discussions && fs.existsSync(DISCUSSIONS_MAP_PATH)) {
    try {
      discussionMap = JSON.parse(fs.readFileSync(DISCUSSIONS_MAP_PATH, 'utf8'));
    } catch {
      discussionMap = {};
    }
  }

  const files = collectCaseFiles(CASES_DIR);
  const cases: NormalizedTurtleSoupCase[] = [];
  const indexItems: CaseIndexItem[] = [];

  for (const file of files) {
    const raw = yaml.load(fs.readFileSync(file, 'utf8')) as RawTurtleSoupCase;
    const normalized = normalizeCase(raw, discussionMap[raw.id]);
    cases.push(normalized);

    fs.writeFileSync(
      path.join(outCasesDir, `${normalized.id}.json`),
      JSON.stringify(normalized, null, 2),
      'utf8',
    );

    indexItems.push({
      id: normalized.id,
      title: normalized.title,
      author: normalized.author,
      size: normalized.size,
      category: normalized.category,
      difficulty: normalized.difficulty,
      tags: normalized.tags,
      content_warning: normalized.content_warning,
      presentation: normalized.presentation,
      surface: normalized.surface,
      host_opening: normalized.host_opening,
      key_fact_count: normalized.key_facts.length,
      discussion_url: normalized.discussion_url,
      discussion_number: normalized.discussion_number,
    });
  }

  // An incremental build must publish the same case files as a clean build.
  const activeIds = new Set(indexItems.map(item => item.id));
  for (const entry of fs.readdirSync(outCasesDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.json') && !activeIds.has(entry.name.slice(0, -5))) {
      fs.unlinkSync(path.join(outCasesDir, entry.name));
    }
  }

  const indexPayload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    count: indexItems.length,
    cases: indexItems,
  };

  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(indexPayload, null, 2), 'utf8');

  // Keep existing reaction counts only for cases that are still published.
  const statsPath = path.join(outDir, 'stats.json');
  if (fs.existsSync(statsPath)) {
    const stats = JSON.parse(fs.readFileSync(statsPath, 'utf8')) as CaseStatsMap;
    stats.cases = Object.fromEntries(Object.entries(stats.cases).filter(([id]) => activeIds.has(id)));
    fs.writeFileSync(statsPath, JSON.stringify(stats, null, 2), 'utf8');
  } else {
    const emptyStats: CaseStatsMap = {
      updatedAt: new Date().toISOString(),
      cases: Object.fromEntries(
        indexItems.map((item) => [
          item.id,
          {
            likes: 0,
            mindblown: 0,
            brainburn: 0,
            comments: 0,
            hotScore: 0,
            discussionUrl: item.discussion_url,
            discussionNumber: item.discussion_number,
          },
        ]),
      ),
    };
    fs.writeFileSync(statsPath, JSON.stringify(emptyStats, null, 2), 'utf8');
  }

  return { indexItems, cases };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { indexItems } = buildIndex();
  console.log(`📦 索引构建完成：已生成 dist/index.json 与 ${indexItems.length} 个独立案例 JSON。`);
}
