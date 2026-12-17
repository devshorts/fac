import { describe, expect, it } from 'vitest';

import { changedHunk } from '../../../testing/changed-file-fixtures.js';
import { type DiffWindow, findPinnedHunk, hunkAtRow, hunkOnScreen, scrollToHunk } from './hunk-selection.js';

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

describe('findPinnedHunk', () => {
  const edit = (start: number, text = 'new') =>
    changedHunk({ start, lines: [' before', '-old', `+${text}`, ' after'] });

  it('finds the same object first', () => {
    const pinned = edit(20);

    expect(findPinnedHunk([edit(20), pinned], pinned)).toBe(1);
  });

  it('finds the hunk with the same lines after hunks and line numbers moved', () => {
    expect(findPinnedHunk([edit(20, 'other'), edit(60)], edit(20))).toBe(1);
  });

  it('takes the nearest of several hunks with the same lines', () => {
    expect(findPinnedHunk([edit(1), edit(30), edit(90)], edit(40))).toBe(1);
  });

  it('finds an edited hunk by the base lines it covers', () => {
    const joined = changedHunk({ start: 14, lines: [' a', '-b', ' c', ' d', ' e', ' f', ' before', '-old', '+newer'] });

    expect(findPinnedHunk([edit(1, 'above'), joined, edit(40, 'below')], edit(20))).toBe(1);
  });

  it('takes the hunk that covers most of the base lines', () => {
    const touching = changedHunk({ start: 18, lines: ['-a', '-b', '-c'] });
    const covering = changedHunk({ start: 21, lines: ['-old', '-after', '-more'] });

    expect(findPinnedHunk([touching, covering], edit(20))).toBe(1);
  });

  it('counts a hunk without base lines as one line', () => {
    const added = (text: string) => ({ ...changedHunk({ start: 1, lines: [`+${text}`] }), oldStart: 0 });

    expect(findPinnedHunk([added('two')], added('one'))).toBe(0);
  });

  it('finds nothing when no hunk has the lines', () => {
    expect(findPinnedHunk([edit(1, 'other')], edit(20))).toBeUndefined();
    expect(findPinnedHunk([], edit(20))).toBeUndefined();
  });
});
