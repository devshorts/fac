import { clampIndex } from '../../clamp.js';
import { clampScroll } from '../task-view-state.js';

/** The diff of the selected file as the pane shows it. */
export interface DiffWindow {
  /** First row of each shown hunk, ascending. */
  readonly hunkRows: readonly number[];
  readonly lineCount: number;
  /** Visible rows. */
  readonly viewport: number;
}

/** The hunk a diff row belongs to. */
export function hunkAtRow(hunkRows: readonly number[], row: number): number {
  return Math.max(
    hunkRows.findLastIndex(first => first <= row),
    0
  );
}

function rowsOfHunk(hunk: number, { hunkRows, lineCount }: DiffWindow): { first: number; end: number } {
  return { first: hunkRows[hunk] ?? 0, end: hunkRows[hunk + 1] ?? lineCount };
}

/** `hunk` while one of its rows is on screen, else the first hunk on screen. */
export function hunkOnScreen(hunk: number, scroll: number, window: DiffWindow): number {
  const { first, end } = rowsOfHunk(hunk, window);
  const visible = first < scroll + window.viewport && end > scroll;

  return visible ? hunk : hunkAtRow(window.hunkRows, scroll);
}

/** The scroll that shows `hunk`: unchanged when all of it is on screen, else its header on the top row, or as near as the end allows. */
export function scrollToHunk(hunk: number, scroll: number, window: DiffWindow): number {
  const { first, end } = rowsOfHunk(hunk, window);
  const current = clampScroll(scroll, window.lineCount, window.viewport);
  if (first >= current && end <= current + window.viewport) {
    return current;
  }

  return clampScroll(first, window.lineCount, window.viewport);
}

/** `hunk` moved by `delta` and kept among the shown hunks. */
export function stepHunk(hunk: number, delta: -1 | 1, window: DiffWindow): number {
  return clampIndex(hunk + delta, window.hunkRows.length);
}
