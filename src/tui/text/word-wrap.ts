import { span, type Span, type StyledLine } from './styled-text.js';

interface Range {
  readonly start: number;
  readonly end: number;
}

/**
 * Character ranges of each wrapped row of `text`. A row breaks at the last space that fits (the space is
 * dropped) or, when a word is longer than the row, mid-word. Rows after the first are `continuationWidth` wide.
 */
function wrapRanges(text: string, firstWidth: number, continuationWidth: number): Range[] {
  const ranges: Range[] = [];
  let start = 0;
  let width = firstWidth;
  while (text.length - start > width) {
    const space = text.lastIndexOf(' ', start + width);
    const breaksAtSpace = space > start;
    const end = breaksAtSpace ? space : start + width;
    ranges.push({ start, end });
    start = breaksAtSpace ? end + 1 : end;
    width = continuationWidth;
  }
  return [...ranges, { start, end: text.length }];
}

/** The pieces of `spans` that cover characters [start, end), each keeping its span's style. */
function sliceSpans(spans: readonly Span[], range: Range): Span[] {
  const pieces: Span[] = [];
  let offset = 0;
  for (const piece of spans) {
    const from = Math.max(range.start - offset, 0);
    const to = Math.min(range.end - offset, piece.text.length);
    if (to > from) {
      pieces.push({ ...piece, text: piece.text.slice(from, to) });
    }
    offset += piece.text.length;
  }
  return pieces;
}

/** Word-wraps each plain line to `width` columns; words longer than the width hard-break. Never adds "...". */
export function wrapLines(lines: readonly string[], width: number): string[] {
  const columns = Math.max(width, 1);
  return lines.flatMap((line) => wrapRanges(line, columns, columns).map((range) => line.slice(range.start, range.end)));
}

/**
 * Word-wraps spans to `width`, keeping each word's style. Continuation lines start with `indent` spaces
 * (tone 'text'). Width < indent + 1 behaves as indent 0. Never adds "...".
 */
export function wrapSpans(spans: readonly Span[], request: { width: number; indent: number }): StyledLine[] {
  const width = Math.max(request.width, 1);
  const indent = width < request.indent + 1 ? 0 : request.indent;
  const text = spans.map((piece) => piece.text).join('');
  const ranges = wrapRanges(text, width, width - indent);
  const padding = indent > 0 ? [span(' '.repeat(indent), 'text')] : [];
  return ranges.map((range, index) => ({
    spans: index === 0 ? sliceSpans(spans, range) : [...padding, ...sliceSpans(spans, range)],
  }));
}

/** A dim label padded to `labelWidth`, then the value; wrapped value rows start under the value. */
export function labelledRow(label: string, value: readonly Span[], request: { labelWidth: number; width: number }): StyledLine[] {
  return wrapSpans([span(label.padEnd(request.labelWidth), 'dim'), ...value], { width: request.width, indent: request.labelWidth });
}

/** Cuts spans to at most `width` characters with no marker (header lines, status row). */
export function clipSpans(spans: readonly Span[], width: number): Span[] {
  return sliceSpans(spans, { start: 0, end: Math.max(width, 0) });
}
