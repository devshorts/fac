import { describe, expect, it } from 'vitest';

import { hunkAtRow, hunkOnScreen, scrollToHunk, type DiffWindow } from './hunk-selection.js';

/** Hunks at rows 0-5, 6-19 and 20-29, ten rows on screen. */
const WINDOW: DiffWindow = { hunkRows: [0, 6, 20], lineCount: 30, viewport: 10 };

describe('hunkAtRow', () => {
  it.each([
    { row: 0, expected: 0 },
    { row: 5, expected: 0 },
    { row: 6, expected: 1 },
    { row: 29, expected: 2 },
  ])('row $row belongs to hunk $expected', ({ row, expected }) => {
    expect(hunkAtRow(WINDOW.hunkRows, row)).toBe(expected);
  });

  it('is 0 without hunks', () => {
    expect(hunkAtRow([], 3)).toBe(0);
  });
});

describe('hunkOnScreen', () => {
  it.each([
    { name: 'keeps a hunk with a row on screen', hunk: 0, scroll: 5, expected: 0 },
    { name: 'moves down to the first hunk on screen', hunk: 0, scroll: 6, expected: 1 },
    { name: 'keeps a hunk whose header is the last row on screen', hunk: 2, scroll: 11, expected: 2 },
    { name: 'moves up to the first hunk on screen', hunk: 2, scroll: 3, expected: 0 },
  ])('$name', ({ hunk, scroll, expected }) => {
    expect(hunkOnScreen(hunk, scroll, WINDOW)).toBe(expected);
  });
});

describe('scrollToHunk', () => {
  it.each([
    { name: 'stays when the whole hunk is on screen', hunk: 0, scroll: 0, expected: 0 },
    { name: 'puts the header of a partly shown hunk on the top row', hunk: 1, scroll: 0, expected: 6 },
    { name: 'stops at the end of the diff', hunk: 2, scroll: 0, expected: 20 },
    { name: 'scrolls back up to an earlier hunk', hunk: 0, scroll: 12, expected: 0 },
  ])('$name', ({ hunk, scroll, expected }) => {
    expect(scrollToHunk(hunk, scroll, WINDOW)).toBe(expected);
  });

  it('goes as near to the top row as the end of the diff allows', () => {
    expect(scrollToHunk(2, 0, { hunkRows: [0, 6, 28], lineCount: 30, viewport: 10 })).toBe(20);
  });
});
