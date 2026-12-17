import { displayWidth } from './display-width.js';

const GRAPHEMES = new Intl.Segmenter();
const PRINTABLE_ASCII = /^[ -~]*$/;

/** UTF-16 length of the leading `segments` that fit in `width` columns together. */
function fittingLength(segments: Iterable<Intl.SegmentData>, width: number): number {
  let length = 0;
  let columns = 0;

  for (const { segment } of segments) {
    columns += displayWidth(segment);
    if (columns > width) {
      break;
    }
    length += segment.length;
  }

  return length;
}

/** End of the grapheme that starts at `start`. */
export function graphemeEnd(text: string, start: number): number {
  if (PRINTABLE_ASCII.test(text.slice(start, start + 2))) {
    return Math.min(start + 1, text.length);
  }
  const [first] = GRAPHEMES.segment(text.slice(start));

  return start + (first?.segment.length ?? 0);
}

/** End of the longest piece from `start` that fits in `width` columns; `start` when the width is 0 or less. */
export function fittingEnd(text: string, start: number, width: number): number {
  if (width <= 0) {
    return start;
  }
  // One character past the cut, because a combining mark there belongs to the last character before it.
  if (PRINTABLE_ASCII.test(text.slice(start, start + width + 1))) {
    return Math.min(start + width, text.length);
  }

  return start + fittingLength(GRAPHEMES.segment(text.slice(start)), width);
}

/** Start of the longest suffix that fits in `width` columns; `text.length` when the width is 0 or less. */
export function fittingStart(text: string, width: number): number {
  if (width <= 0) {
    return text.length;
  }
  if (PRINTABLE_ASCII.test(text.slice(-width - 1))) {
    return Math.max(text.length - width, 0);
  }

  return text.length - fittingLength([...GRAPHEMES.segment(text)].reverse(), width);
}
