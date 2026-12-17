import type { Tone } from './theme.js';

import { displayWidth, padToWidth } from './display-width.js';
import { fittingEnd, fittingStart, graphemeEnd } from './grapheme-fit.js';
import { lineText, span, type Span, spansWidth, type StyledLine } from './styled-text.js';

/** UTF-16 offsets; both fall between graphemes, so no cut splits a character. */
interface Range {
  readonly start: number;
  readonly end: number;
}

/** A column narrower than this has no room for a CJK character or an emoji. */
const WIDE_CHARACTER_COLUMNS = 2;

/** The last space in (start, end] that no combining mark makes part of a character. */
function lastSpace(text: string, start: number, end: number): number | undefined {
  let space = text.lastIndexOf(' ', end);
  while (space > start && graphemeEnd(text, space) !== space + 1) {
    space = text.lastIndexOf(' ', space - 1);
  }

  return space > start ? space : undefined;
}

/**
 * Ranges of each wrapped row of `text`. A row breaks at the last space that fits (the space is dropped) or, when a
 * word is longer than the row, mid-word. Rows after the first are `continuationWidth` columns wide. A character wider
 * than its row gets the row to itself.
 */
function wrapRanges(text: string, firstWidth: number, continuationWidth: number): Range[] {
  const rowEnd = (start: number, width: number) => Math.max(fittingEnd(text, start, width), graphemeEnd(text, start));
  const ranges: Range[] = [];
  let start = 0;
  let fit = rowEnd(start, firstWidth);
  while (fit < text.length) {
    const space = lastSpace(text, start, fit);
    ranges.push({ start, end: space ?? fit });
    start = space === undefined ? fit : space + 1;
    fit = rowEnd(start, continuationWidth);
  }

  return [...ranges, { start, end: text.length }];
}

/** The pieces of `spans` that cover offsets [start, end), each keeping its span's style. */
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

/** The offsets of each row of one plain line word-wrapped to `width` columns; a space a row breaks at is in no row. */
export function wrapLine(line: string, width: number): Range[] {
  const columns = Math.max(width, 1);

  return wrapRanges(line, columns, columns);
}

/** Word-wraps each plain line to `width` columns; words longer than the width hard-break. Never adds "...". */
export function wrapLines(lines: readonly string[], width: number): string[] {
  return lines.flatMap(line => wrapLine(line, width).map(range => line.slice(range.start, range.end)));
}

/**
 * Word-wraps spans to `width`, keeping each word's style. Continuation lines start with `indent` spaces
 * (tone 'text'). A width with no room for a wide character after the indent behaves as indent 0. Never adds "...".
 */
export function wrapSpans(spans: readonly Span[], request: { width: number; indent: number }): StyledLine[] {
  const width = Math.max(request.width, 1);
  const indent = width < request.indent + WIDE_CHARACTER_COLUMNS ? 0 : request.indent;
  const ranges = wrapRanges(lineText({ spans }), width, width - indent);
  const padding = indent > 0 ? [span(' '.repeat(indent), 'text')] : [];

  return ranges.map((range, index) => ({
    spans: index === 0 ? sliceSpans(spans, range) : [...padding, ...sliceSpans(spans, range)],
  }));
}

/**
 * A label, dim unless `labelTone` is set, padded to `labelWidth`, then the value; the value wraps on its own, so it
 * starts on the label row and wrapped value rows start under it. When the value column has no room for a wide
 * character, label and value wrap together.
 */
export function labelledRow(
  label: string,
  value: readonly Span[],
  request: { labelWidth: number; width: number; labelTone?: Tone }
): StyledLine[] {
  const labelSpan = span(padToWidth(label, request.labelWidth), request.labelTone ?? 'dim');
  const labelColumns = spansWidth([labelSpan]);
  const valueWidth = request.width - labelColumns;
  if (valueWidth < WIDE_CHARACTER_COLUMNS) {
    return wrapSpans([labelSpan, ...value], { width: request.width, indent: request.labelWidth });
  }
  const padding = span(' '.repeat(labelColumns), 'text');

  return wrapSpans(value, { width: valueWidth, indent: 0 }).map((row, index) => ({
    spans: [index === 0 ? labelSpan : padding, ...row.spans],
  }));
}

/** Every line of `spans` indented by `indent` columns. */
export function indented(spans: readonly Span[], request: { indent: number; width: number }): StyledLine[] {
  return labelledRow('', spans, { labelWidth: request.indent, width: request.width });
}

/** Cuts spans to at most `width` columns with no marker (header lines, status row). */
export function clipSpans(spans: readonly Span[], width: number): Span[] {
  return sliceSpans(spans, { start: 0, end: fittingEnd(lineText({ spans }), 0, width) });
}

/** The marker that ends text cut by `truncateText`, `truncateSpans` and `cutLines`. */
export const ELLIPSIS = '...';

const CUT_START = '..';

/** `text` cut to at most `width` columns, ending in ELLIPSIS when cut. */
export function truncateText(text: string, width: number): string {
  if (displayWidth(text) <= width) {
    return text;
  }
  const keep = Math.max(width - ELLIPSIS.length, 0);

  return `${text.slice(0, fittingEnd(text, 0, keep))}${ELLIPSIS.slice(0, Math.max(width - keep, 0))}`;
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

/** `text` cut to at most `width` columns by losing its start, which `..` replaces. */
export function truncateStart(text: string, width: number): string {
  if (displayWidth(text) <= width) {
    return text;
  }
  const keep = Math.max(width - CUT_START.length, 0);

  return `${CUT_START.slice(0, Math.max(width, 0))}${text.slice(fittingStart(text, keep))}`;
}

/** Spans cut to at most `width` columns, ending in ELLIPSIS (styled as the last kept piece) when cut. */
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
