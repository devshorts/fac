import { describe, expect, it } from 'vitest';

import { changedFile, sampleChangeSet } from '../../../testing/changed-file-fixtures.js';
import { lineAt } from '../../../testing/line-at.js';
import { tonesOf } from '../../../testing/span-tones.js';
import { lineText } from '../../text/styled-text.js';
import { changeListLines, changeSummaryLine } from './file-list-lines.js';

const BOARD = sampleChangeSet([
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

    expect(lines.every(line => lineText(line).length === 36)).toBe(true);
  });

  it('gives each status its colour', () => {
    const lines = changeListLines(BOARD.files, { selected: 9, focused: false, width: 48, rows: 10 });
    const statusTone = (row: number) => lineAt(lines, row).spans.find(piece => /^[AMDR] $/.test(piece.text))?.tone;

    expect([0, 1, 2, 3].map(statusTone)).toEqual(['text', 'green', 'red', 'magenta']);
    expect(tonesOf(lines[0])).toContainEqual(['* ', 'yellow']);

    expect(
      tonesOf(lines[0])
        .slice(-2)
        .map(([, tone]) => tone)
    ).toEqual(['green', 'red']);
  });

  it('fills the selected row while the list has focus and only colours it otherwise', () => {
    const focused = lineAt(changeListLines(BOARD.files, { selected: 1, focused: true, width: 36, rows: 10 }), 1);
    const blurred = lineAt(changeListLines(BOARD.files, { selected: 1, focused: false, width: 36, rows: 10 }), 1);

    expect(focused.spans).toEqual([expect.objectContaining({ tone: 'ink', background: 'cyan', bold: true })]);
    expect(blurred.spans).toEqual([expect.objectContaining({ tone: 'cyan', bold: true })]);
  });

  it('shows the new path of a rename that does not fit, and bin for a binary file', () => {
    const files = [
      changedFile('docs/tab-strip.png', { status: 'added', binary: true, additions: 0, deletions: 0, hunks: [] }),
      changedFile('src/a-new-name-for-it.ts', {
        status: 'renamed',
        oldPath: 'src/the-old-name-of-it.ts',
        hunks: [],
        additions: 0,
        deletions: 0,
      }),
    ];

    const lines = changeListLines(files, { selected: 9, focused: false, width: 40, rows: 10 });

    expect(lineText(lineAt(lines, 0))).toMatch(/^ {4}A docs\/tab-strip\.png +bin$/);
    expect(tonesOf(lines[0]).at(-1)?.[1]).toBe('dim');
    expect(lineText(lineAt(lines, 1))).toMatch(/^ {4}R src\/a-new-name-for-it\.ts +\+0 -0$/);
  });

  it('windows the rows so the selected file stays in view', () => {
    const lines = changeListLines(BOARD.files, { selected: 3, focused: true, width: 36, rows: 2 });

    expect(lines.map(line => lineText(line).slice(0, 5))).toEqual(['    D', '> * R']);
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
    expect(tonesOf(changeSummaryLine(sampleChangeSet([]), 60))).toEqual([['0 files', 'text']]);
  });
});
