import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownPreviewProps {
  content: string;
  className?: string;
}

const KEYWORD_SET = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'default', 'def', 'delete', 'do', 'elif', 'else', 'enum', 'export', 'extends',
  'false', 'finally', 'for', 'from', 'function', 'if', 'implements', 'import',
  'in', 'interface', 'let', 'new', 'null', 'of', 'private', 'protected', 'public',
  'readonly', 'return', 'static', 'super', 'switch', 'this', 'throw', 'true',
  'try', 'type', 'typeof', 'undefined', 'var', 'void', 'while', 'yield',
]);

const HASH_COMMENT_LANGS = new Set(['bash', 'sh', 'zsh', 'shell', 'py', 'python', 'yaml', 'yml', 'toml', 'env']);

function isSafeUrl(url: string, allowDataImage = false): boolean {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (allowDataImage && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return true;
  return false;
}

function highlightCodeLine(line: string, lang: string, lineKey: number): React.ReactNode {
  const lowerLang = lang.toLowerCase();
  const useHashComment = HASH_COMMENT_LANGS.has(lowerLang);
  const tokens: React.ReactNode[] = [];

  // Single-pass tokenizer avoids any chained regex corruption
  const pattern = useHashComment
    ? /(#.*$)|("(?:\.|[^"\\])*"|'(?:\.|[^'\\])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g
    : /(\/\/.*$|\/\*.*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokIdx = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }

    const [full, comment, str, num, ident] = match;
    if (comment) {
      tokens.push(
        <span key={`${lineKey}-${tokIdx++}`} className="text-slate-500 italic">
          {comment}
        </span>
      );
    } else if (str) {
      const after = line.slice(match.index + full.length);
      const isJsonKey = (lowerLang === 'json' || lowerLang === 'jsonc') && /^\s*:/.test(after);
      tokens.push(
        <span
          key={`${lineKey}-${tokIdx++}`}
          className={isJsonKey ? 'text-sky-300' : 'text-emerald-300'}
        >
          {str}
        </span>
      );
    } else if (num) {
      tokens.push(
        <span key={`${lineKey}-${tokIdx++}`} className="text-amber-300">
          {num}
        </span>
      );
    } else if (ident) {
      if (KEYWORD_SET.has(ident)) {
        tokens.push(
          <span key={`${lineKey}-${tokIdx++}`} className="text-violet-300 font-medium">
            {ident}
          </span>
        );
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(ident) && ident.length > 1) {
        tokens.push(
          <span key={`${lineKey}-${tokIdx++}`} className="text-cyan-300">
            {ident}
          </span>
        );
      } else {
        tokens.push(ident);
      }
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }

  return tokens.length > 0 ? tokens : line;
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false);
  const lang = language.trim().split(/\s+/)[0] || '';
  const codeLines = code.split('\n');

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be blocked in non-HTTPS contexts
    }
  }

  return (
    <div className="my-2.5 rounded-xl border border-slate-700/80 bg-[#070d1c] overflow-hidden shadow-sm">
      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900/90 border-b border-slate-800/90">
        <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
          {lang || 'code'}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800/80 hover:bg-slate-700 text-[10px] text-slate-300 transition"
        >
          {copied ? <><Check className="w-3 h-3 text-emerald-400" /> Copied</> : <><Copy className="w-3 h-3" /> Copy</>}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[11.5px] leading-relaxed font-mono text-slate-200 m-0">
        <code>
          {codeLines.map((line, i) => (
            <React.Fragment key={i}>
              {highlightCodeLine(line, lang, i)}
              {i < codeLines.length - 1 ? '\n' : null}
            </React.Fragment>
          ))}
        </code>
      </pre>
    </div>
  );
}

/**
 * Parses inline markdown into React nodes:
 * - inline code: `` `code` `` or ``` ``code`` ```
 * - images: `![alt](url)`
 * - links: `[label](url)`
 * - bold: `**text**` / `__text__`
 * - italic: `*text*` / `_text_`
 * - strikethrough: `~~text~~`
 */
function renderInline(text: string, keyPrefix = 'in'): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let k = 0;

  while (i < text.length) {
    // Inline code with 1+ backticks
    if (text[i] === '`') {
      let tickCount = 0;
      while (i + tickCount < text.length && text[i + tickCount] === '`') {
        tickCount++;
      }
      const fence = '`'.repeat(tickCount);
      const closeIdx = text.indexOf(fence, i + tickCount);
      if (closeIdx !== -1) {
        let inner = text.slice(i + tickCount, closeIdx);
        if (tickCount > 1 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim().length > 0) {
          inner = inner.slice(1, -1);
        }
        nodes.push(
          <code key={`${keyPrefix}-c-${k++}`} className="md-inline-code">
            {inner}
          </code>
        );
        i = closeIdx + tickCount;
        continue;
      }
    }

    // Inline image ![alt](url)
    if (text[i] === '!' && text[i + 1] === '[') {
      const rest = text.slice(i);
      const imgMatch = rest.match(/^!\[([^\]]*)\]\(([^)\s]+)\)/);
      if (imgMatch && isSafeUrl(imgMatch[2], true)) {
        nodes.push(
          <img
            key={`${keyPrefix}-img-${k++}`}
            src={imgMatch[2]}
            alt={imgMatch[1]}
            className="inline-block max-w-full rounded-lg border border-slate-700 my-1"
          />
        );
        i += imgMatch[0].length;
        continue;
      }
    }

    // Link [label](url)
    if (text[i] === '[') {
      const rest = text.slice(i);
      const linkMatch = rest.match(/^\[([^\]]+)\]\(([^)\s]+)\)/);
      if (linkMatch && isSafeUrl(linkMatch[2])) {
        nodes.push(
          <a
            key={`${keyPrefix}-a-${k++}`}
            href={linkMatch[2]}
            target="_blank"
            rel="noreferrer"
            className="text-sky-400 hover:text-sky-300 underline underline-offset-2"
          >
            {renderInline(linkMatch[1], `${keyPrefix}-al-${k}`)}
          </a>
        );
        i += linkMatch[0].length;
        continue;
      }
    }

    // Bold **text** or __text__
    if (text.startsWith('**', i) || text.startsWith('__', i)) {
      const delim = text.slice(i, i + 2);
      const closeIdx = text.indexOf(delim, i + 2);
      if (closeIdx > i + 2) {
        nodes.push(
          <strong key={`${keyPrefix}-b-${k++}`} className="font-semibold text-slate-100">
            {renderInline(text.slice(i + 2, closeIdx), `${keyPrefix}-bl-${k}`)}
          </strong>
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // Strikethrough ~~text~~
    if (text.startsWith('~~', i)) {
      const closeIdx = text.indexOf('~~', i + 2);
      if (closeIdx > i + 2) {
        nodes.push(
          <del key={`${keyPrefix}-s-${k++}`} className="line-through text-slate-500">
            {renderInline(text.slice(i + 2, closeIdx), `${keyPrefix}-sl-${k}`)}
          </del>
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // Italic *text* or _text_
    if ((text[i] === '*' || text[i] === '_') && text[i + 1] !== ' ' && text[i + 1] !== text[i]) {
      const delim = text[i];
      const prevChar = i > 0 ? text[i - 1] : ' ';
      const allowOpen = delim === '*' || /\W/.test(prevChar);
      if (allowOpen) {
        const closeIdx = text.indexOf(delim, i + 1);
        if (closeIdx > i + 1 && text[closeIdx - 1] !== ' ') {
          nodes.push(
            <em key={`${keyPrefix}-em-${k++}`} className="italic text-slate-200">
              {renderInline(text.slice(i + 1, closeIdx), `${keyPrefix}-eml-${k}`)}
            </em>
          );
          i = closeIdx + 1;
          continue;
        }
      }
    }

    // Plain text chunk until next potential special token
    const nextSpecial = text.slice(i + 1).search(/[`![*~_]/);
    const end = nextSpecial === -1 ? text.length : i + 1 + nextSpecial;
    nodes.push(text.slice(i, end));
    i = end;
  }

  return nodes;
}

function splitTableRow(row: string): string[] {
  const trimmed = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

export function MarkdownPreview({ content, className = '' }: MarkdownPreviewProps) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Fenced code block: ```lang or ~~~lang
    const fenceMatch = rawLine.match(/^\s*(```+|~~~+)(.*)$/);
    if (fenceMatch) {
      const fenceMarker = fenceMatch[1];
      const fenceChar = fenceMarker[0];
      const fenceLen = fenceMarker.length;
      const language = fenceMatch[2].trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const closeMatch = lines[i].match(/^\s*([`~]{3,})\s*$/);
        if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push(
        <CodeBlock key={`code-${i}`} code={codeLines.join('\n')} language={language} />
      );
      continue;
    }

    // Empty line
    if (!trimmed) {
      blocks.push(<div key={`sp-${i}`} className="h-1.5" />);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-slate-800" />);
      i++;
      continue;
    }

    // Headings # .. ######
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const headingClasses: Record<number, string> = {
        1: 'text-lg font-bold text-slate-50 mt-2 mb-2 pb-1 border-b border-slate-800/80',
        2: 'text-base font-bold text-sky-300 mt-4 mb-1.5',
        3: 'text-sm font-semibold text-slate-100 mt-3 mb-1',
        4: 'text-xs font-semibold uppercase tracking-wide text-slate-300 mt-2.5 mb-1',
        5: 'text-xs font-semibold text-slate-300 mt-2 mb-0.5',
        6: 'text-xs font-medium text-slate-400 mt-2 mb-0.5',
      };
      const Tag = (`h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6');
      blocks.push(
        <Tag key={`h-${i}`} className={headingClasses[level]}>
          {renderInline(text, `h-${i}`)}
        </Tag>
      );
      i++;
      continue;
    }

    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(rawLine);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim().length > 0) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="my-2.5 overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-900/90 text-slate-200 border-b border-slate-800">
              <tr>
                {headers.map((h, ci) => (
                  <th key={ci} className="px-3 py-2 font-semibold whitespace-nowrap">
                    {renderInline(h, `th-${i}-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 bg-slate-950/40">
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-3 py-1.5 text-slate-300 align-top">
                      {renderInline(row[ci] ?? '', `td-${i}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="my-2 pl-3 border-l-2 border-sky-500/70 bg-sky-500/5 py-1.5 pr-2 rounded-r-lg text-xs text-slate-300 space-y-1"
        >
          {quoteLines.map((ql, qi) => (
            <p key={qi} className="leading-relaxed">
              {renderInline(ql, `bq-${i}-${qi}`)}
            </p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Task checklist item
    const checkMatch = rawLine.match(/^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (checkMatch) {
      const indentLevel = Math.floor(checkMatch[1].length / 2);
      const checked = checkMatch[2].toLowerCase() === 'x';
      blocks.push(
        <div
          key={`chk-${i}`}
          className="flex items-start gap-2 text-xs text-slate-200 my-1"
          style={{ paddingLeft: `${indentLevel * 14}px` }}
        >
          <input type="checkbox" readOnly checked={checked} className="mt-0.5 accent-sky-500" />
          <span className={checked ? 'line-through text-slate-400 leading-relaxed' : 'leading-relaxed'}>
            {renderInline(checkMatch[3], `chk-${i}`)}
          </span>
        </div>
      );
      i++;
      continue;
    }

    // Bullet list item
    const bulletMatch = rawLine.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bulletMatch) {
      const indentLevel = Math.floor(bulletMatch[1].length / 2);
      blocks.push(
        <div
          key={`li-${i}`}
          className="flex items-start gap-2 text-xs text-slate-300 my-0.5 leading-relaxed"
          style={{ paddingLeft: `${indentLevel * 14}px` }}
        >
          <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-sky-400/80 shrink-0" />
          <span className="min-w-0 flex-1">{renderInline(bulletMatch[2], `li-${i}`)}</span>
        </div>
      );
      i++;
      continue;
    }

    // Ordered list item
    const ordMatch = rawLine.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (ordMatch) {
      const indentLevel = Math.floor(ordMatch[1].length / 2);
      blocks.push(
        <div
          key={`ol-${i}`}
          className="flex items-start gap-2 text-xs text-slate-300 my-0.5 leading-relaxed"
          style={{ paddingLeft: `${indentLevel * 14}px` }}
        >
          <span className="text-sky-400 font-mono text-[11px] shrink-0">{ordMatch[2]}.</span>
          <span className="min-w-0 flex-1">{renderInline(ordMatch[3], `ol-${i}`)}</span>
        </div>
      );
      i++;
      continue;
    }

    // Paragraph
    blocks.push(
      <p key={`p-${i}`} className="text-xs text-slate-300 leading-relaxed break-words">
        {renderInline(rawLine, `p-${i}`)}
      </p>
    );
    i++;
  }

  return <div className={`space-y-1 ${className}`}>{blocks}</div>;
}
