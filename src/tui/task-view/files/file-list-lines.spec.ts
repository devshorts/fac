import stringWidth from 'string-width';
import { describe, expect, it } from 'vitest';

import { changedFile, sampleChangeSet } from '../../../testing/changed-file-fixtures.js';
import { lineAt } from '../../../testing/line-at.js';
import { tonesOf } from '../../../testing/span-tones.js';
import { lineText } from '../../text/styled-text.js';
import { changeListLines, changeSummaryLine } from './file-list-lines.js';

const BOARD = sampleChangeSet([
  changedFile('d.txt', { status: 'renamed', oldPath: 'c.txt', additions: 2, deletions: 0, commit: 'uncommitted' }),
  changedFile('src/tui/app.tsx', { additions: 24, deletions: 6, commit: 'both' }),
  changedFile('src/tui/old-pane.ts', { status: 'deleted', additions: 0, deletions: 17 }),
  changedFile('src/views/changed-files.ts', { status: 'added', additions: 142, deletions: 0 }),
]);

describe('changeListLines', () => {
  it('lines up the marks and counts of the files at every depth, under dim directory rows', () => {
    const lines = changeListLines(BOARD.files, { selected: 0, focused: true, width: 36, rows: 10 });

    expect(lines.map(lineText)).toEqual([
      '> * R c.txt -> d.txt          +2  -0',
      '      src/',
      '        tui/',
      '  * M     app.tsx            +24  -6',
      '    D     old-pane.ts         +0 -17',
      '        views/',
      '    A     changed-files.ts  +142  -0',
    ]);

    expect([1, 2, 5].flatMap(row => tonesOf(lines[row]).map(([, tone]) => tone))).toEqual(['dim', 'dim', 'dim']);
  });

  it('gives each status its colour', () => {
    const lines = changeListLines(BOARD.files, { selected: 9, focused: false, width: 48, rows: 10 });
    const statusTone = (row: number) => lineAt(lines, row).spans.find(piece => /^[AMDR] $/.test(piece.text))?.tone;

    expect([3, 6, 4, 0].map(statusTone)).toEqual(['text', 'green', 'red', 'magenta']);
    expect(tonesOf(lines[3])).toContainEqual(['* ', 'yellow']);

    expect(
      tonesOf(lines[3])
        .slice(-2)
        .map(([, tone]) => tone)
    ).toEqual(['green', 'red']);
  });

  it('fills the selected row while the list has focus and only colours it otherwise', () => {
    const focused = lineAt(changeListLines(BOARD.files, { selected: 1, focused: true, width: 36, rows: 10 }), 3);
    const blurred = lineAt(changeListLines(BOARD.files, { selected: 1, focused: false, width: 36, rows: 10 }), 3);

    expect(focused.spans).toEqual([expect.objectContaining({ tone: 'ink', background: 'cyan', bold: true })]);
    expect(blurred.spans).toEqual([expect.objectContaining({ tone: 'cyan', bold: true })]);
  });

  it('shows the new name of a rename that does not fit, and bin for a binary file', () => {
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

    expect(lines.map(lineText)).toEqual([
      '      docs/',
      expect.stringMatching(/^ {4}A {3}tab-strip\.png +bin$/),
      '      src/',
      expect.stringMatching(/^ {4}R {3}a-new-name-for-it\.ts +\+0 -0$/),
    ]);

    expect(tonesOf(lines[1]).at(-1)?.[1]).toBe('dim');
  });

  it.each([
    { name: 'within its directory', oldPath: 'src/old.ts', label: 'old.ts -> a.ts' },
    { name: 'from another directory', oldPath: 'lib/a.ts', label: 'lib/a.ts -> a.ts' },
    { name: 'up from a subdirectory', oldPath: 'src/deep/a.ts', label: 'deep/a.ts -> a.ts' },
  ])('names what a file renamed $name was called', ({ oldPath, label }) => {
    const files = [changedFile('src/a.ts', { status: 'renamed', oldPath })];

    const lines = changeListLines(files, { selected: 9, focused: false, width: 60, rows: 10 });

    expect(lines.map(line => lineText(line).trimEnd())).toEqual([
      '      src/',
      expect.stringMatching(new RegExp(`^ {4}R {3}${label} +\\+1 -1$`)),
    ]);
  });

  it.each([36, 20, 10])('fits the rows of long names at every depth in %i columns', width => {
    const parents = ['a-rather-long-directory-name', 'one-more-long-directory-name', 'third', 'fourth', 'fifth'];

    const files = parents
      .map((_, level) => [...parents.slice(0, level + 1), 'zz-a-file-with-quite-a-long-name.ts'].join('/'))
      .toReversed()
      .map(path => changedFile(path));

    const lines = changeListLines(files, { selected: 0, focused: true, width, rows: 20 }).map(lineText);

    expect(lines).toHaveLength(parents.length + files.length);
    expect(lines.filter(line => line.length > width)).toEqual([]);
  });

  it('marks a cut name and a cut directory, and keeps eight columns of a deep name', () => {
    const files = [
      changedFile('a-directory-name-wider-than-the-list/a-file-name-wider-than-the-list.ts'),
      changedFile('b/1.ts'),
      changedFile('b/c/1.ts'),
      changedFile('b/c/d/1.ts'),
      changedFile('b/c/d/e/1.ts'),
      changedFile('b/c/d/e/f/a-deep-name.ts'),
    ];

    const lines = changeListLines(files, { selected: 9, focused: false, width: 26, rows: 20 }).map(lineText);

    expect(lines[0]).toBe('      ..der-than-the-list/');
    expect(lines[1]).toBe('    M   ..he-list.ts +1 -1');
    expect(lines.at(-1)).toBe('    M       ..ame.ts +1 -1');
  });

  it('starts the counts of a wide name in the column of the others', () => {
    const files = [changedFile('\u6F22\u5B57.ts'), changedFile('plain.ts')];

    const lines = changeListLines(files, { selected: 9, focused: false, width: 40, rows: 10 }).map(lineText);

    const countColumn = (line: string) => stringWidth(line.slice(0, line.indexOf('+1')));
    expect(lines.map(countColumn)).toEqual([35, 35]);
  });

  it('shows only the new name of a rename that is too wide in columns', () => {
    const files = [changedFile(`${'\u5B57'.repeat(8)}.ts`, { status: 'renamed', oldPath: `${'\u6F22'.repeat(8)}.ts` })];

    const lines = changeListLines(files, { selected: 9, focused: false, width: 40, rows: 10 }).map(lineText);

    expect(lines).toEqual([expect.stringMatching(/^ {4}R \u5B57{8}\.ts +\+1 -1$/)]);
  });

  it('windows the rows so the selected file stays in view', () => {
    const lines = changeListLines(BOARD.files, { selected: 3, focused: true, width: 36, rows: 2 });

    expect(lines.map(line => lineText(line).trimEnd())).toEqual([
      '        views/',
      expect.stringMatching(/^> {3}A {5}changed-files\.ts/),
    ]);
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
