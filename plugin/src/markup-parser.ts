import type { AllowedMarkupTag, MarkupNode } from './types.js';

export const ALLOWED_MARKUP_TAGS: ReadonlySet<AllowedMarkupTag> = new Set([
  'red',
  'amber',
  'emerald',
  'cyan',
  'violet',
  'muted',
  'mono',
  'serif',
  'hand',
  'strike',
  'shake',
]);

export interface MarkupParseError {
  message: string;
  index: number;
}

export interface MarkupParseResult {
  nodes: MarkupNode[];
  errors: MarkupParseError[];
}

/**
 * Linear O(n) safe inline markup parser for `{tag:content}` syntax.
 * - Supports `\{` and `\}` escapes for literal braces.
 * - Disallows nested tags and unknown tags.
 * - Never produces HTML; output nodes are strictly plain text + allowlisted tag.
 */
export function parseSurfaceMarkup(input: string): MarkupParseResult {
  const nodes: MarkupNode[] = [];
  const errors: MarkupParseError[] = [];
  let textBuf = '';
  let i = 0;

  const flushText = () => {
    if (textBuf.length > 0) {
      nodes.push({ type: 'text', value: textBuf });
      textBuf = '';
    }
  };

  while (i < input.length) {
    const ch = input[i];

    // Escape sequence for literal braces
    if (ch === '\\' && i + 1 < input.length && (input[i + 1] === '{' || input[i + 1] === '}')) {
      textBuf += input[i + 1];
      i += 2;
      continue;
    }

    if (ch === '}') {
      errors.push({ message: '发现未配对的右花括号 `}`（如需字面符号请使用 `\\}` 转义）', index: i });
      textBuf += ch;
      i += 1;
      continue;
    }

    if (ch === '{') {
      const startIndex = i;
      let j = i + 1;
      let colonIndex = -1;
      let closeIndex = -1;
      let nestedOpen = -1;

      while (j < input.length) {
        if (input[j] === '\\' && j + 1 < input.length && (input[j + 1] === '{' || input[j + 1] === '}')) {
          j += 2;
          continue;
        }
        if (input[j] === '{') {
          nestedOpen = j;
          break;
        }
        if (input[j] === ':' && colonIndex === -1) {
          colonIndex = j;
          j += 1;
          continue;
        }
        if (input[j] === '}') {
          closeIndex = j;
          break;
        }
        j += 1;
      }

      if (nestedOpen !== -1) {
        errors.push({
          message: '不支持嵌套样式标记（不能在 `{tag:...}` 内部再次使用 `{`）',
          index: nestedOpen,
        });
        textBuf += input.slice(startIndex, nestedOpen);
        i = nestedOpen;
        continue;
      }

      if (closeIndex === -1) {
        errors.push({
          message: '发现未闭合的左花括号 `{`（如需字面符号请使用 `\\{` 转义）',
          index: startIndex,
        });
        textBuf += input.slice(startIndex);
        break;
      }

      if (colonIndex === -1) {
        errors.push({
          message: `样式标记 \`${input.slice(startIndex, closeIndex + 1)}\` 缺少冒号分隔符，格式应为 \`{tag:内容}\``,
          index: startIndex,
        });
        textBuf += input.slice(startIndex, closeIndex + 1);
        i = closeIndex + 1;
        continue;
      }

      const rawTag = input.slice(startIndex + 1, colonIndex).trim();
      const rawContent = input
        .slice(colonIndex + 1, closeIndex)
        .replace(/\\([{}])/g, '$1');

      if (!ALLOWED_MARKUP_TAGS.has(rawTag as AllowedMarkupTag)) {
        errors.push({
          message: `不支持的样式标签 \`${rawTag}\`，合法标签为：${[...ALLOWED_MARKUP_TAGS].join(', ')}`,
          index: startIndex,
        });
        textBuf += rawContent;
        i = closeIndex + 1;
        continue;
      }

      if (rawContent.length === 0) {
        errors.push({
          message: `样式标签 \`{${rawTag}:}\` 内容不能为空`,
          index: startIndex,
        });
        i = closeIndex + 1;
        continue;
      }

      flushText();
      nodes.push({
        type: 'styled',
        tag: rawTag as AllowedMarkupTag,
        value: rawContent,
      });
      i = closeIndex + 1;
      continue;
    }

    textBuf += ch;
    i += 1;
  }

  flushText();
  return { nodes, errors };
}

/**
 * Strip markup syntax and return pure plain text (useful for LLM prompts & PR previews).
 */
export function stripSurfaceMarkup(input: string): string {
  const { nodes } = parseSurfaceMarkup(input);
  return nodes.map((n) => n.value).join('');
}

/**
 * Detect potential raw HTML tags inside surface text.
 */
export function containsRawHtml(input: string): boolean {
  return /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^>]*)?>/.test(input);
}
