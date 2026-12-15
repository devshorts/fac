import { describe, expect, it } from 'vitest';

import { addedFile, changedFile, changedHunk, changeSetOf } from '../../testing/changed-file-fixtures.js';
import { lineText, type StyledLine } from '../text/styled-text.js';
import { changeListLines, changeSummaryLine, diffLines } from './changes-lines.js';

function tonesOf(line: StyledLine | undefined): [string, string][] {
  return (line?.spans ?? []).map((piece) => [piece.text, piece.tone]);
}

const TWO_HUNKS = changedFile('src/a.ts', {
  commit: 'both',
  hunks: [
    changedHunk({ start: 9, lines: [' keep', '-old', '+new'], context: 'export function a() {' }),
    changedHunk({ start: 120, lines: ['+added'], commit: 'uncommitted', context: 'export function b() {' }),
  ],
});

describe('diffLines', () => {
  it('numbers both sides, marks the selected hunk and tags the uncommitted one', () => {
    const { lines } = diffLines(TWO_HUNKS, { width: 70, limit: 500, selectedHunk: 1 });

    expect(lines.map((line) => lineText(line).trimEnd())).toEqual([
      '           @@ -9,2 +9,2 @@ export function a() {',
      '    9    9  keep',
      '   10      -old',
      '        10 +new',
      '|          @@ -120,0 +120,1 @@ export function b() {  * uncommitted',
      '|      120 +added',
    ]);
  });

  it('colours added lines green, removed lines red, context plain, headers in the hunk tone and the tag yellow', () => {
    const { lines } = diffLines(TWO_HUNKS, { width: 70, limit: 500, selectedHunk: 1 });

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
    const { lines } = diffLines(TWO_HUNKS, { width: 40, limit: 500, selectedHunk: 0 });

    expect(lineText(lines[4]!)).toBe('           @@ -120,0 +120  * uncommitted');
    expect(lines.every((line) => lineText(line).length <= 40)).toBe(true);
  });

  it('reports the first row of each hunk', () => {
    const result = diffLines(TWO_HUNKS, { width: 70, limit: 500, selectedHunk: 0 });

    expect(result).toMatchObject({ hunkRows: [0, 4], total: 6, shown: 6 });
  });

  it('cuts a long diff at the limit and says how to see the rest', () => {
    const file = addedFile('fixture.diff', 1240);

    const first = diffLines(file, { width: 60, limit: 500, selectedHunk: 0 });
    const last = diffLines(file, { width: 60, limit: 1000, selectedHunk: 0 });
    const all = diffLines(file, { width: 60, limit: 1500, selectedHunk: 0 });

    expect(first).toMatchObject({ shown: 500, total: 1241 });
    expect(tonesOf(first.lines.at(-1))).toEqual([
      ['Showing 500 of 1241 lines. ', 'text'],
      ['e', 'cyan'],
      [' shows 500 more.', 'text'],
    ]);
    expect(lineText(last.lines.at(-1)!)).toBe('Showing 1000 of 1241 lines. e shows 241 more.');
    expect(all.lines).toHaveLength(1241);
  });

  it('leaves hunks past the limit out of the hunk rows', () => {
    expect(diffLines(TWO_HUNKS, { width: 60, limit: 4, selectedHunk: 0 }).hunkRows).toEqual([0]);
  });

  it('strips terminal control sequences from the code', () => {
    const file = changedFile('a.txt', { hunks: [changedHunk({ start: 1, lines: ['+\u001B[2Jx\ty'] })] });

    expect(lineText(diffLines(file, { width: 60, limit: 500, selectedHunk: 0 }).lines[1]!)).toBe('|    1 +x   y');
  });
});

const BOARD = changeSetOf([
  changedFile('src/tui/app.tsx', { additions: 24, deletions: 6, commit: 'both' }),
  changedFile('src/views/changed-files.ts', { status: 'added', additions: 142, deletions: 0 }),
  changedFile('src/tui/old-pane.ts', { status: 'deleted', additions: 0, deletions: 17 }),
  changedFile('d.txt', { status: 'renamed', oldPath: 'c.txt', additions: 2, deletions: 0, commit: 'uncommitted' }),
]);

describe('changeListLines', () => {
  it('lines up the marker, status, path and counts, and cuts the start of a long path', () => {
    const lines = changeListLines(BOARD.files, { selected: 0, focused: true, width: 36, rows: 10 });

    expect(lines.map(lineText)).toEqual([
      '> * M src/tui/app.tsx        +24  -6',
      '    A ..ws/changed-files.ts +142  -0',
      '    D src/tui/old-pane.ts     +0 -17',
      '  * R c.txt -> d.txt          +2  -0',
    ]);
    expect(lines.every((line) => lineText(line).length === 36)).toBe(true);
  });

  it('gives each status its colour', () => {
    const lines = changeListLines(BOARD.files, { selected: 9, focused: false, width: 48, rows: 10 });
    const statusTone = (row: number) => lines[row]!.spans.find((piece) => /^[AMDR] $/.test(piece.text))?.tone;

    expect([0, 1, 2, 3].map(statusTone)).toEqual(['text', 'green', 'red', 'magenta']);
    expect(tonesOf(lines[0])).toContainEqual(['* ', 'yellow']);
    expect(tonesOf(lines[0]).slice(-2).map(([, tone]) => tone)).toEqual(['green', 'red']);
  });

  it('fills the selected row while the list has focus and only colours it otherwise', () => {
    const focused = changeListLines(BOARD.files, { selected: 1, focused: true, width: 36, rows: 10 })[1]!;
    const blurred = changeListLines(BOARD.files, { selected: 1, focused: false, width: 36, rows: 10 })[1]!;

    expect(focused.spans).toEqual([expect.objectContaining({ tone: 'ink', background: 'cyan', bold: true })]);
    expect(blurred.spans).toEqual([expect.objectContaining({ tone: 'cyan', bold: true })]);
  });

  it('shows the new path of a rename that does not fit, and bin for a binary file', () => {
    const files = [
      changedFile('docs/tab-strip.png', { status: 'added', binary: true, additions: 0, deletions: 0, hunks: [] }),
      changedFile('src/a-new-name-for-it.ts', { status: 'renamed', oldPath: 'src/the-old-name-of-it.ts', hunks: [], additions: 0, deletions: 0 }),
    ];

    const lines = changeListLines(files, { selected: 9, focused: false, width: 40, rows: 10 });

    expect(lineText(lines[0]!)).toMatch(/^    A docs\/tab-strip\.png +bin$/);
    expect(tonesOf(lines[0]).at(-1)?.[1]).toBe('dim');
    expect(lineText(lines[1]!)).toMatch(/^    R src\/a-new-name-for-it\.ts +\+0 -0$/);
  });

  it('windows the rows so the selected file stays in view', () => {
    const lines = changeListLines(BOARD.files, { selected: 3, focused: true, width: 36, rows: 2 });

    expect(lines.map((line) => lineText(line).slice(0, 5))).toEqual(['    D', '> * R']);
  });
});

describe('changeSummaryLine', () => {
  it('colours the counts and the uncommitted part', () => {
    expect(tonesOf(changeSummaryLine(BOARD, 60))).toEqual([
      ['4 files', 'text'],
      [' +168', 'green'],
      [' -23', 'red'],
      [', 2 uncommitted', 'yellow'],
    ]);
  });

  it('reads "0 files" for an empty set', () => {
    expect(tonesOf(changeSummaryLine(changeSetOf([]), 60))).toEqual([['0 files', 'text']]);
  });
});
