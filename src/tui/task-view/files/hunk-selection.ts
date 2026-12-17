import type { ChangedHunk } from '../../../git/change-set.js';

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

/**
 * Index of the hunk that holds the pinned one's lines: the same object; else equal lines (kind and text), the nearest
 * by oldStart; else the largest overlap of old-side lines. undefined when there is none.
 */
export function findPinnedHunk(hunks: readonly ChangedHunk[], pinned: ChangedHunk): number | undefined {
  const same = hunks.indexOf(pinned);
  if (same >= 0) {
    return same;
  }

  const distance = (hunk: ChangedHunk) => Math.abs(hunk.oldStart - pinned.oldStart);
  const [nearest] = hunks.filter(hunk => hasEqualLines(hunk, pinned)).sort((a, b) => distance(a) - distance(b));
  if (nearest !== undefined) {
    return hunks.indexOf(nearest);
  }

  const overlaps = hunks.map(hunk => oldSideOverlap(hunk, pinned));
  const largest = Math.max(0, ...overlaps);

  return largest === 0 ? undefined : overlaps.indexOf(largest);
}

function hasEqualLines(left: ChangedHunk, right: ChangedHunk): boolean {
  return (
    left.lines.length === right.lines.length &&
    left.lines.every((line, index) => {
      const other = right.lines[index];

      return line.kind === other?.kind && line.text === other.text;
    })
  );
}

/** Base lines both hunks cover; 0 or less when they are apart. Edits elsewhere in the file do not shift these lines. */
function oldSideOverlap(left: ChangedHunk, right: ChangedHunk): number {
  return Math.min(oldEnd(left), oldEnd(right)) - Math.max(left.oldStart, right.oldStart);
}

/** The line after the hunk's old side; a hunk with no old lines takes up the line it is anchored to. */
function oldEnd(hunk: ChangedHunk): number {
  return hunk.oldStart + Math.max(hunk.oldLines, 1);
}
