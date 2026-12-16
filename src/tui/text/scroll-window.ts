import { clamp } from '../clamp.js';

/** The part of a scrolled text that shows. All values are lines. */
export interface ScrollWindow {
  /** Clamped first visible line. */
  readonly scroll: number;
  /** `rows` when everything fits, else rows - 1 (at least 0): the last row holds the signs. */
  readonly viewport: number;
  readonly lineCount: number;
  readonly above: number;
  readonly below: number;
}

export function scrollWindow(request: { lineCount: number; rows: number; scroll: number }): ScrollWindow {
  const { lineCount, rows } = request;
  const viewport = lineCount <= rows ? rows : Math.max(rows - 1, 0);
  const scroll = clamp(request.scroll, 0, Math.max(lineCount - viewport, 0));

  return { scroll, viewport, lineCount, above: scroll, below: Math.max(lineCount - scroll - viewport, 0) };
}
