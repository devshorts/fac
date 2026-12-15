import { Lexer, type Token, type Tokens } from 'marked';

import type { Tone } from './theme.js';

import { webLinkUrl } from '../terminal/terminal-hyperlink.js';
import { EMPTY_LINE, span, type Span, type StyledLine } from './styled-text.js';
import { wrapSpans } from './word-wrap.js';

interface InlineStyle {
  readonly tone: Tone;
  readonly bold: boolean;
}

const TEXT_STYLE: InlineStyle = { tone: 'text', bold: false };
const QUOTE_MARKER = '> ';

function styled(text: string, style: InlineStyle): Span {
  return span(text, style.tone, style.bold ? { bold: true } : {});
}

function tokenText(token: Token): string {
  const text: unknown = 'text' in token ? token.text : undefined;

  return typeof text === 'string' ? text : token.raw;
}

function linkSpans(token: Tokens.Link, style: InlineStyle): Span[] {
  const label = inlineSpans(token.tokens, style);
  const url = webLinkUrl(token.href);

  return url === undefined ? label : label.map(piece => ({ ...piece, tone: 'code', underline: true, url }));
}

function inlineSpan(token: Token, style: InlineStyle): Span[] {
  switch (token.type) {
    case 'text':
      return 'tokens' in token && token.tokens !== undefined
        ? inlineSpans(token.tokens, style)
        : [styled(tokenText(token), style)];
    case 'escape':
      return [styled(tokenText(token), style)];
    case 'codespan':
      return [span(tokenText(token), 'code', style.bold ? { bold: true } : {})];
    case 'strong':
      return inlineSpans(token.tokens ?? [], { ...style, bold: true });
    case 'em':
    case 'del':
      return inlineSpans(token.tokens ?? [], style);
    case 'link':
      return linkSpans(token as Tokens.Link, style);
    case 'br':
      return [styled('\n', style)];
    case 'image':
      return [styled(tokenText(token), style)];
    default:
      return [styled(token.raw, style)];
  }
}

function inlineSpans(tokens: readonly Token[], style: InlineStyle): Span[] {
  return tokens.flatMap(token => inlineSpan(token, style));
}

/** Splits spans at newlines, so source line breaks inside a paragraph stay line breaks. */
function splitRows(spans: readonly Span[]): Span[][] {
  const rows: Span[][] = [[]];

  for (const piece of spans) {
    piece.text.split('\n').forEach((part, index) => {
      if (index > 0) {
        rows.push([]);
      }
      if (part.length > 0) {
        rows.at(-1)?.push({ ...piece, text: part });
      }
    });
  }

  return rows;
}

function wrappedRows(spans: readonly Span[], width: number): StyledLine[] {
  return splitRows(spans).flatMap(row => (row.length === 0 ? [EMPTY_LINE] : wrapSpans(row, { width, indent: 0 })));
}

function codeLines(text: string, width: number): StyledLine[] {
  const columns = Math.max(width, 1);

  return text.split('\n').flatMap(line => {
    if (line.length === 0) {
      return [EMPTY_LINE];
    }
    const rows: StyledLine[] = [];

    for (let start = 0; start < line.length; start += columns) {
      rows.push({ spans: [span(line.slice(start, start + columns), 'code')] });
    }

    return rows;
  });
}

/** Puts `first` before the first line and `rest` before every other line. */
function prefixed(lines: readonly StyledLine[], prefixes: { first: Span; rest: Span }): StyledLine[] {
  return lines.map((line, index) => ({ spans: [index === 0 ? prefixes.first : prefixes.rest, ...line.spans] }));
}

function listItemMarker(list: Tokens.List, index: number): string {
  if (list.ordered) {
    return `${(list.start === '' ? 1 : list.start) + index}.`;
  }

  return /^\s*([-*+])/.exec(list.items[index]?.raw ?? '')?.[1] ?? '-';
}

function listLines(list: Tokens.List, width: number): StyledLine[] {
  return list.items.flatMap((item, index) => {
    const leading = /^\s*/.exec(item.raw)?.[0] ?? '';
    const marker = `${leading}${listItemMarker(list, index)} `;
    const body = blocksLines(item.tokens, width - marker.length);
    const lines = body.length === 0 ? [EMPTY_LINE] : body;

    return prefixed(lines, { first: span(marker, 'text'), rest: span(' '.repeat(marker.length), 'text') });
  });
}

function quoteLines(quote: Tokens.Blockquote, width: number): StyledLine[] {
  const body = blocksLines(quote.tokens, width - QUOTE_MARKER.length).map(line => ({
    spans: line.spans.map(piece => ({ ...piece, tone: 'dim' as const })),
  }));

  const marker = span(QUOTE_MARKER, 'dim');

  return prefixed(body, { first: marker, rest: marker });
}

function blockLines(token: Token, width: number): StyledLine[] {
  switch (token.type) {
    case 'heading':
      return wrappedRows(inlineSpans(token.tokens ?? [], { tone: 'bright', bold: true }), width);
    case 'paragraph':
    case 'text':
      return wrappedRows(
        'tokens' in token && token.tokens !== undefined
          ? inlineSpans(token.tokens, TEXT_STYLE)
          : [styled(tokenText(token), TEXT_STYLE)],
        width
      );
    case 'code':
      return codeLines(tokenText(token), width);
    case 'list':
      return listLines(token as Tokens.List, width);
    case 'blockquote':
      return quoteLines(token as Tokens.Blockquote, width);
    case 'hr':
      return [{ spans: [span('---', 'dim')] }];
    case 'space':
      return [];
    default:
      return wrappedRows([styled(token.raw.replace(/\n+$/, ''), TEXT_STYLE)], width);
  }
}

function newlineCount(text: string): number {
  return text.split('\n').length - 1;
}

function trailingNewlines(text: string): number {
  return /\n*$/.exec(text)?.[0].length ?? 0;
}

/** Renders block tokens in order, keeping the blank lines between them that the source had. */
function blocksLines(tokens: readonly Token[], width: number): StyledLine[] {
  const lines: StyledLine[] = [];
  let gap = 0;

  for (const token of tokens) {
    if (token.type === 'space') {
      gap += newlineCount(token.raw);
      continue;
    }
    if (lines.length > 0) {
      lines.push(...Array.from({ length: Math.max(gap - 1, 0) }, () => EMPTY_LINE));
    }
    lines.push(...blockLines(token, width));
    gap = trailingNewlines(token.raw);
  }

  return lines;
}

/**
 * Renders markdown source lines to styled lines wrapped to `width`. The marked lexer parses; this module
 * only maps its tokens to styled spans: headings bold bright without marks, inline code in the code tone,
 * bold, list markers with continuation indents, dim quotes with their marker, fenced code without fences,
 * links as spans with `url`. Never truncates.
 */
export function renderMarkdown(source: readonly string[], width: number): StyledLine[] {
  return blocksLines(new Lexer({ gfm: true }).lex(source.join('\n')), Math.max(width, 1));
}
