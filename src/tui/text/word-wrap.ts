import type { Tone } from './theme.js';

import { span, type Span, spansWidth, type StyledLine } from './styled-text.js';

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

  return lines.flatMap(line => wrapRanges(line, columns, columns).map(range => line.slice(range.start, range.end)));
}

/**
 * Word-wraps spans to `width`, keeping each word's style. Continuation lines start with `indent` spaces
 * (tone 'text'). Width < indent + 1 behaves as indent 0. Never adds "...".
 */
export function wrapSpans(spans: readonly Span[], request: { width: number; indent: number }): StyledLine[] {
  const width = Math.max(request.width, 1);
  const indent = width < request.indent + 1 ? 0 : request.indent;
  const text = spans.map(piece => piece.text).join('');
  const ranges = wrapRanges(text, width, width - indent);
  const padding = indent > 0 ? [span(' '.repeat(indent), 'text')] : [];

  return ranges.map((range, index) => ({
    spans: index === 0 ? sliceSpans(spans, range) : [...padding, ...sliceSpans(spans, range)],
  }));
}

/**
 * A label, dim unless `labelTone` is set, padded to `labelWidth`, then the value; the value wraps on its own, so it starts on the label row and
 * wrapped value rows start under it. Too narrow for a value column: label and value wrap together.
 */
export function labelledRow(
  label: string,
  value: readonly Span[],
  request: { labelWidth: number; width: number; labelTone?: Tone }
): StyledLine[] {
  const labelSpan = span(label.padEnd(request.labelWidth), request.labelTone ?? 'dim');
  const valueWidth = request.width - labelSpan.text.length;
  if (valueWidth < 1) {
    return wrapSpans([labelSpan, ...value], { width: request.width, indent: request.labelWidth });
  }
  const padding = span(' '.repeat(labelSpan.text.length), 'text');

  return wrapSpans(value, { width: valueWidth, indent: 0 }).map((row, index) => ({
    spans: [index === 0 ? labelSpan : padding, ...row.spans],
  }));
}

/** Every line of `spans` indented by `indent` columns. */
export function indented(spans: readonly Span[], request: { indent: number; width: number }): StyledLine[] {
  return labelledRow('', spans, { labelWidth: request.indent, width: request.width });
}

/** Cuts spans to at most `width` characters with no marker (header lines, status row). */
export function clipSpans(spans: readonly Span[], width: number): Span[] {
  return sliceSpans(spans, { start: 0, end: Math.max(width, 0) });
}

/** The marker that ends text cut by `truncateText`, `truncateSpans` and `cutLines`. */
export const ELLIPSIS = '...';

const CUT_START = '..';

/** `text` cut to at most `width` characters, ending in ELLIPSIS when cut. */
export function truncateText(text: string, width: number): string {
  if (text.length <= width) {
    return text;
  }
  const keep = Math.max(width - ELLIPSIS.length, 0);

  return `${text.slice(0, keep)}${ELLIPSIS.slice(0, Math.max(width - keep, 0))}`;
}

/** The first `rows` lines, each at most `width` wide; the last one ends in ELLIPSIS when lines were cut. */
export function cutLines(lines: readonly StyledLine[], request: { rows: number; width: number }): StyledLine[] {
  if (lines.length <= request.rows) {
    return [...lines];
  }
  const kept = lines.slice(0, Math.max(request.rows, 0));

  return kept.map((line, index) =>
    index === kept.length - 1 ? { spans: truncateSpans([...line.spans, span(ELLIPSIS, 'text')], request.width) } : line
  );
}

/** `text` cut to at most `width` characters by losing its start, which `..` replaces. */
export function truncateStart(text: string, width: number): string {
  if (text.length <= width) {
    return text;
  }
  const keep = Math.max(width - CUT_START.length, 0);

  return `${CUT_START.slice(0, Math.max(width, 0))}${text.slice(text.length - keep)}`;
}

/** Spans cut to at most `width` characters, ending in ELLIPSIS (styled as the last kept piece) when cut. */
export function truncateSpans(spans: readonly Span[], width: number): Span[] {
  if (width <= 0) {
    return [];
  }
  const [first] = spans;
  if (first === undefined || spansWidth(spans) <= width) {
    return [...spans];
  }
  const keep = Math.max(width - ELLIPSIS.length, 0);
  const kept = clipSpans(spans, keep);
  const last = kept.at(-1) ?? { ...first, text: '' };

  return [
    ...kept.slice(0, kept.length === 0 ? 0 : -1),
    { ...last, text: `${last.text}${ELLIPSIS.slice(0, width - keep)}` },
  ];
}
