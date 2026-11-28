import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parseSurfaceMarkup, containsRawHtml } from '../plugin/src/markup-parser.js';
import type { CaseSize, RawTurtleSoupCase } from '../plugin/src/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const CASES_DIR = path.join(ROOT_DIR, 'cases');
const SCHEMA_PATH = path.join(ROOT_DIR, 'schema', 'case.schema.json');

const SIZE_FACT_BOUNDS: Record<CaseSize, { min: number; max: number }> = {
  quick: { min: 1, max: 3 },
  standard: { min: 2, max: 5 },
  deep: { min: 3, max: 8 },
};

export interface ValidationIssue {
  file: string;
  message: string;
}

export function collectCaseFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectCaseFiles(full));
    } else if (entry.isFile() && /\.(ya?ml)$/i.test(entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

export function validateAllCases(targetFiles?: string[]): {
  ok: boolean;
  checkedCount: number;
  issues: ValidationIssue[];
} {
  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validateSchema = ajv.compile(schema);

  const allFiles = collectCaseFiles(CASES_DIR);
  const filesToCheck =
    targetFiles && targetFiles.length > 0
      ? targetFiles.map((f) => path.resolve(ROOT_DIR, f))
      : allFiles;

  const issues: ValidationIssue[] = [];
  const seenIds = new Map<string, string>();

  // Build global ID map across all cases for uniqueness checking
  for (const file of allFiles) {
    const rel = path.relative(ROOT_DIR, file);
    try {
      const parsed = yaml.load(fs.readFileSync(file, 'utf8')) as Partial<RawTurtleSoupCase> | null;
      if (parsed && typeof parsed.id === 'string') {
        if (seenIds.has(parsed.id)) {
          issues.push({
            file: rel,
            message: `重复的案例 ID "${parsed.id}"（已存在于 ${seenIds.get(parsed.id)}）`,
          });
        } else {
          seenIds.set(parsed.id, rel);
        }
      }
    } catch {
      // Syntax errors will be reported in the main pass below
    }
  }

  for (const file of filesToCheck) {
    const rel = path.relative(ROOT_DIR, file);
    if (!fs.existsSync(file)) {
      issues.push({ file: rel, message: '文件不存在' });
      continue;
    }

    let data: RawTurtleSoupCase;
    try {
      const loaded = yaml.load(fs.readFileSync(file, 'utf8'));
      if (!loaded || typeof loaded !== 'object') {
        issues.push({ file: rel, message: 'YAML 内容必须是一个对象' });
        continue;
      }
      data = loaded as RawTurtleSoupCase;
    } catch (err) {
      issues.push({
        file: rel,
        message: `YAML 语法解析失败: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    // 1. JSON Schema validation
    if (!validateSchema(data)) {
      for (const err of validateSchema.errors ?? []) {
        issues.push({
          file: rel,
          message: `Schema 校验失败 (${err.instancePath || '/'}): ${err.message}`,
        });
      }
      continue;
    }

    // 2. Filename must match id
    const baseName = path.basename(file, path.extname(file));
    if (baseName !== data.id) {
      issues.push({
        file: rel,
        message: `文件名 "${baseName}" 与 YAML 中的 id "${data.id}" 不一致`,
      });
    }

    // 3. Parent directory must match size
    const parentDirName = path.basename(path.dirname(file));
    if (parentDirName !== data.size) {
      issues.push({
        file: rel,
        message: `所在目录 "cases/${parentDirName}/" 与声明的 size "${data.size}" 不一致`,
      });
    }

    // 4. key_facts count vs size bounds
    const bounds = SIZE_FACT_BOUNDS[data.size];
    if (data.key_facts.length < bounds.min || data.key_facts.length > bounds.max) {
      issues.push({
        file: rel,
        message: `size="${data.size}" 的 key_facts 数量应为 ${bounds.min}~${bounds.max} 条，当前为 ${data.key_facts.length} 条`,
      });
    }

    // 5. key_facts ID uniqueness (if specified)
    const factIds = new Set<string>();
    for (const kf of data.key_facts) {
      if (kf.id) {
        if (factIds.has(kf.id)) {
          issues.push({ file: rel, message: `key_facts 中存在重复 id "${kf.id}"` });
        }
        factIds.add(kf.id);
      }
    }

    // 6. Safe inline markup validation + anti-HTML check
    if (containsRawHtml(data.surface)) {
      issues.push({
        file: rel,
        message: 'surface 中禁止包含原生 HTML 标签，请改用安全行内语法 `{tag:内容}`',
      });
    }

    const parsedMarkup = parseSurfaceMarkup(data.surface);
    for (const err of parsedMarkup.errors) {
      issues.push({
        file: rel,
        message: `surface 样式标记错误 (位置 ${err.index}): ${err.message}`,
      });
    }
  }

  return {
    ok: issues.length === 0,
    checkedCount: filesToCheck.length,
    issues,
  };
}

// CLI entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const result = validateAllCases(args);
  if (!result.ok) {
    console.error(`❌ 校验失败，共发现 ${result.issues.length} 个问题：\n`);
    for (const issue of result.issues) {
      console.error(`  • [${issue.file}] ${issue.message}`);
    }
    process.exit(1);
  }
  console.log(`✅ 校验通过！共检查 ${result.checkedCount} 个海龟汤案例，全部符合规范。`);
}
