import stringWidth from 'string-width';
import { describe, expect, it } from 'vitest';

import { addedFile, changedFile, changedHunk, longChangedFile } from '../../../testing/changed-file-fixtures.js';
import { lineAt } from '../../../testing/line-at.js';
import { tonesOf } from '../../../testing/span-tones.js';
import { lineText } from '../../text/styled-text.js';
import { diffLines, limitShowingHunk } from './diff-lines.js';

const TWO_HUNKS = changedFile('src/a.ts', {
  commit: 'both',
  hunks: [
    changedHunk({ start: 9, lines: [' keep', '-old', '+new'], context: 'export function a() {' }),
    changedHunk({ start: 120, lines: ['+added'], commit: 'uncommitted', context: 'export function b() {' }),
  ],
});

describe('diffLines', () => {
  it('numbers both sides, marks the selected hunk and tags the uncommitted one', () => {
    const { lines } = diffLines(TWO_HUNKS, { width: 70, limit: 500, selectedHunk: 1, moreKey: 'e' });

    expect(lines.map(line => lineText(line).trimEnd())).toEqual([
      '           @@ -9,2 +9,2 @@ export function a() {',
      '    9    9  keep',
      '   10      -old',
      '        10 +new',
      '|          @@ -120,0 +120,1 @@ export function b() {  * uncommitted',
      '|      120 +added',
    ]);
  });

  it('colours added lines green, removed lines red, context plain, headers in the hunk tone and the tag yellow', () => {
    const { lines } = diffLines(TWO_HUNKS, { width: 70, limit: 500, selectedHunk: 1, moreKey: 'e' });

    expect(tonesOf(lines[1]).at(-1)).toEqual([' keep', 'text']);
    expect(tonesOf(lines[2]).at(-1)).toEqual(['-old', 'red']);
    expect(tonesOf(lines[3]).at(-1)).toEqual(['+new', 'green']);
    expect(tonesOf(lines[4])[0]).toEqual(['|', 'cyan']);

    expect(tonesOf(lines[4]).slice(-2)).toEqual([
      ['@@ -120,0 +120,1 @@ export function b() {', 'hunk'],
      ['  * uncommitted', 'yellow'],
    ]);

    expect(tonesOf(lines[5])[1]?.[1]).toBe('dim');
  });

  it('clips long lines, and a long hunk header before its tag', () => {
    const { lines } = diffLines(TWO_HUNKS, { width: 40, limit: 500, selectedHunk: 0, moreKey: 'e' });

    expect(lineText(lineAt(lines, 4))).toBe('           @@ -120,0 +120  * uncommitted');
    expect(lines.every(line => lineText(line).length <= 40)).toBe(true);
  });

  it('clips a long line of wide characters to one row', () => {
    const wide = '\u6F22'.repeat(200);

    const file = changedFile('a.txt', {
      hunks: [changedHunk({ start: 1, lines: [`+${wide}`, '+after'], context: wide })],
    });

    const { lines } = diffLines(file, { width: 40, limit: 500, selectedHunk: 0, moreKey: 'e' });

    expect(lines).toHaveLength(3);
    expect(lines.filter(line => stringWidth(lineText(line)) > 40)).toEqual([]);
    expect(lineText(lineAt(lines, 1))).toContain('+\u6F22');
  });

  it('reports the first row of each hunk', () => {
    const result = diffLines(TWO_HUNKS, { width: 70, limit: 500, selectedHunk: 0, moreKey: 'e' });

    expect(result).toMatchObject({ hunkRows: [0, 4], total: 6, shown: 6 });
  });

  it('cuts a long diff at the limit and says how to see the rest', () => {
    const file = addedFile('fixture.diff', 1240);

    const first = diffLines(file, { width: 60, limit: 500, selectedHunk: 0, moreKey: 'e' });
    const last = diffLines(file, { width: 60, limit: 1000, selectedHunk: 0, moreKey: 'e' });
    const all = diffLines(file, { width: 60, limit: 1500, selectedHunk: 0, moreKey: 'e' });

    expect(first).toMatchObject({ shown: 500, total: 1241 });

    expect(tonesOf(first.lines.at(-1))).toEqual([
      ['Showing 500 of 1241 lines. ', 'text'],
      ['e', 'cyan'],
      [' shows 500 more.', 'text'],
    ]);

    expect(lineText(lineAt(last.lines, -1))).toBe('Showing 1000 of 1241 lines. e shows 241 more.');
    expect(all.lines).toHaveLength(1241);
  });

  it('names no key on the show-more row when none is bound', () => {
    const { lines } = diffLines(addedFile('fixture.diff', 1240), {
      width: 60,
      limit: 500,
      selectedHunk: 0,
      moreKey: undefined,
    });

    expect(lineText(lineAt(lines, -1))).toBe('Showing 500 of 1241 lines.');
  });

  it('leaves hunks past the limit out of the hunk rows', () => {
    expect(diffLines(TWO_HUNKS, { width: 60, limit: 4, selectedHunk: 0, moreKey: 'e' }).hunkRows).toEqual([0]);
  });

  it('strips terminal control sequences from the code', () => {
    const file = changedFile('a.txt', { hunks: [changedHunk({ start: 1, lines: ['+\u001B[2Jx\ty'] })] });

    const { lines } = diffLines(file, { width: 60, limit: 500, selectedHunk: 0, moreKey: 'e' });

    expect(lineText(lineAt(lines, 1))).toBe('|    1 +x   y');
  });
});

describe('limitShowingHunk', () => {
  it.each([
    { name: 'keeps a limit that shows the header', limit: 487, expected: 487 },
    { name: 'raises a limit that cuts the header off', limit: 486, expected: 986 },
  ])('$name', ({ limit, expected }) => {
    expect(limitShowingHunk(longChangedFile(), 1, limit)).toBe(expected);
  });

  it('raises the limit by as many steps as it takes', () => {
    const [first] = addedFile('a.txt', 1240).hunks;
    const file = changedFile('a.txt', { hunks: [first, first].filter(hunk => hunk !== undefined) });

    expect(limitShowingHunk(file, 1, 500)).toBe(1500);
  });
});
