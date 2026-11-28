import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { stripSurfaceMarkup } from '../plugin/src/markup-parser.js';
import type { RawTurtleSoupCase } from '../plugin/src/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const SIZE_LABEL: Record<string, string> = {
  quick: '⚡ 快汤 (3分钟)',
  standard: '🥣 标准汤',
  deep: '🧠 烧脑大汤',
};

const THEME_LABEL: Record<string, string> = {
  classic: '经典书页',
  crimson: '暗红悬疑',
  noir: '冷硬侦探',
  note: '手写便签',
  rule: '规则怪谈',
};

export function renderPrPreviewMarkdown(filePaths: string[]): string {
  const blocks: string[] = [
    '<!-- dsh-turtle-soup-preview -->',
    '## 🐢 海龟汤盲玩预览卡',
    '',
    '> 审核建议：先阅读下方**汤面**尝试盲猜体验，再点开折叠区审阅汤底与逻辑！',
    '',
  ];

  for (const fp of filePaths) {
    const abs = path.resolve(ROOT_DIR, fp);
    if (!fs.existsSync(abs)) continue;
    const raw = yaml.load(fs.readFileSync(abs, 'utf8')) as RawTurtleSoupCase;
    const theme = raw.presentation?.theme ?? 'classic';
    const stars = '★'.repeat(raw.difficulty) + '☆'.repeat(5 - raw.difficulty);
    const plainSurface = stripSurfaceMarkup(raw.surface.trim());
    const warningBadge =
      raw.content_warning && raw.content_warning.length > 0
        ? ` | ⚠️ ${raw.content_warning.join(' / ')}`
        : '';

    blocks.push(`### 🥣 ${raw.title} (\`${raw.id}\`)`);
    blocks.push(
      `**作者**：@${raw.author} | **规模**：${SIZE_LABEL[raw.size] ?? raw.size} | **分类**：${raw.category} | **难度**：${stars} | **主题**：${THEME_LABEL[theme] ?? theme}${warningBadge}`,
    );
    if (raw.tags && raw.tags.length > 0) {
      blocks.push(`**标签**：${raw.tags.map((t) => `\`${t}\``).join(' ')}`);
    }
    blocks.push('');
    blocks.push('#### 汤面');
    blocks.push(
      plainSurface
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n'),
    );
    blocks.push('');
    blocks.push('<details>');
    blocks.push('<summary>🥣 点击展开汤底、关键线索与分级提示（建议先盲猜再看）</summary>');
    blocks.push('');
    blocks.push('#### 完整汤底');
    blocks.push(raw.bottom.trim());
    blocks.push('');
    blocks.push('#### 关键真相节点 (`key_facts`)');
    raw.key_facts.forEach((kf, i) => {
      blocks.push(`- **${kf.id ?? `f${i + 1}`}**${kf.weight ? ` (权重 ${kf.weight})` : ''}: ${kf.fact}`);
    });
    if (raw.hints && raw.hints.length > 0) {
      blocks.push('');
      blocks.push('#### 分级提示 (`hints`)');
      raw.hints.forEach((h, i) => blocks.push(`${i + 1}. ${h}`));
    }
    if (raw.misconceptions && raw.misconceptions.length > 0) {
      blocks.push('');
      blocks.push('#### 常见误区引导 (`misconceptions`)');
      raw.misconceptions.forEach((m) => blocks.push(`- **${m.trigger}** → ${m.nudge}`));
    }
    blocks.push('');
    blocks.push('</details>');
    blocks.push('');
    blocks.push('---');
    blocks.push('');
  }

  return blocks.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2).filter((f) => /\.(ya?ml)$/i.test(f));
  if (files.length === 0) {
    console.log('<!-- dsh-turtle-soup-preview -->\n未检测到新增或修改的 YAML 案例文件。');
    process.exit(0);
  }
  console.log(renderPrPreviewMarkdown(files));
}
