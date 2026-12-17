import stringWidth from 'string-width';
import { describe, expect, it } from 'vitest';

import type { ChangedFile } from '../../../git/change-set.js';

import { changedFile, sampleChangeSet } from '../../../testing/changed-file-fixtures.js';
import { lineAt } from '../../../testing/line-at.js';
import { tonesOf } from '../../../testing/span-tones.js';
import { lineText } from '../../text/styled-text.js';
import { INITIAL_VIEW, type ViewState } from '../task-view-state.js';
import { changeTreeRows, cursorIndex } from './change-tree.js';
import { changeListLines, changeSummaryLine, searchSummaryLine } from './file-list-lines.js';

const BOARD = sampleChangeSet([
  changedFile('d.txt', { status: 'renamed', oldPath: 'c.txt', additions: 2, deletions: 0, commit: 'uncommitted' }),
  changedFile('src/tui/app.tsx', { additions: 24, deletions: 6, commit: 'both' }),
  changedFile('src/tui/old-pane.ts', { status: 'deleted', additions: 0, deletions: 17 }),
  changedFile('src/views/changed-files.ts', { status: 'added', additions: 142, deletions: 0 }),
]);

interface ListRequest {
  /** Where the cursor is; on no row when it is left out. */
  readonly cursor?: Pick<ViewState, 'change'> & Partial<Pick<ViewState, 'changeFolder'>>;
  readonly collapsed?: readonly string[];
  readonly focused?: boolean;
  readonly width: number;
  readonly rows?: number;
}

function listLines(files: readonly ChangedFile[], request: ListRequest) {
  const { cursor, collapsed = [], focused = false, width, rows = 20 } = request;
  const tree = changeTreeRows(files, { changeSearch: '', collapsed: new Set(collapsed) });

  return changeListLines(files, {
    tree,
    cursor: cursor === undefined ? undefined : cursorIndex(tree, { ...INITIAL_VIEW, ...cursor }),
    focused,
    width,
    rows,
  });
}

describe('changeListLines', () => {
  it('lines up the marks and counts of the files at every depth, under dim directory rows', () => {
    const lines = listLines(BOARD.files, { cursor: { change: 0 }, focused: true, width: 36 });

    expect(lines.map(lineText)).toEqual([
      '> * R c.txt -> d.txt          +2  -0',
      '    \u25be src/',
      '    \u25be   tui/',
      '  * M     app.tsx            +24  -6',
      '    D     old-pane.ts         +0 -17',
      '    \u25be   views/',
      '    A     changed-files.ts  +142  -0',
    ]);

    expect([1, 2, 5].flatMap(row => tonesOf(lines[row]).map(([, tone]) => tone))).toEqual(['dim', 'dim', 'dim']);
  });

  it('gives each status its colour', () => {
    const lines = listLines(BOARD.files, { width: 48 });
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
    const focused = lineAt(listLines(BOARD.files, { cursor: { change: 1 }, focused: true, width: 36 }), 3);
    const blurred = lineAt(listLines(BOARD.files, { cursor: { change: 1 }, width: 36 }), 3);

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

    const lines = listLines(files, { width: 40 });

    expect(lines.map(lineText)).toEqual([
      '    \u25be docs/',
      expect.stringMatching(/^ {4}A {3}tab-strip\.png +bin$/),
      '    \u25be src/',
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

    const lines = listLines(files, { width: 60 });

    expect(lines.map(line => lineText(line).trimEnd())).toEqual([
      '    \u25be src/',
      expect.stringMatching(new RegExp(`^ {4}R {3}${label} +\\+1 -1$`)),
    ]);
  });

  it.each([36, 20, 10])('fits the rows of long names at every depth in %i columns', width => {
    const parents = ['a-rather-long-directory-name', 'one-more-long-directory-name', 'third', 'fourth', 'fifth'];

    const files = parents
      .map((_, level) => [...parents.slice(0, level + 1), 'zz-a-file-with-quite-a-long-name.ts'].join('/'))
      .toReversed()
      .map(path => changedFile(path));

    const lines = listLines(files, { cursor: { change: 0 }, focused: true, width }).map(lineText);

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

    const lines = listLines(files, { width: 26 }).map(lineText);

    expect(lines[0]).toBe('    \u25be ..der-than-the-list/');
    expect(lines[1]).toBe('    M   ..he-list.ts +1 -1');
    expect(lines.at(-1)).toBe('    M       ..ame.ts +1 -1');
  });

  it('starts the counts of a wide name in the column of the others', () => {
    const files = [changedFile('\u6F22\u5B57.ts'), changedFile('plain.ts')];

    const lines = listLines(files, { width: 40 }).map(lineText);

    const countColumn = (line: string) => stringWidth(line.slice(0, line.indexOf('+1')));
    expect(lines.map(countColumn)).toEqual([35, 35]);
  });

  it('shows only the new name of a rename that is too wide in columns', () => {
    const files = [changedFile(`${'\u5B57'.repeat(8)}.ts`, { status: 'renamed', oldPath: `${'\u6F22'.repeat(8)}.ts` })];

    const lines = listLines(files, { width: 40 }).map(lineText);

    expect(lines).toEqual([expect.stringMatching(/^ {4}R \u5B57{8}\.ts +\+1 -1$/)]);
  });

  it('windows the rows so the selected file stays in view', () => {
    const lines = listLines(BOARD.files, { cursor: { change: 3 }, focused: true, width: 36, rows: 2 });

    expect(lines.map(line => lineText(line).trimEnd())).toEqual([
      '    \u25be   views/',
      expect.stringMatching(/^> {3}A {5}changed-files\.ts/),
    ]);
  });
});

describe('changeListLines on folders', () => {
  it('marks a collapsed folder and counts its files at the right edge', () => {
    const lines = listLines(BOARD.files, { width: 36, collapsed: ['src/tui/', 'src/views/'] });

    expect(lines.slice(1).map(lineText)).toEqual([
      '    \u25be src/',
      '    \u25b8   tui/                 2 files',
      '    \u25b8   views/                1 file',
    ]);
  });

  it('fills the row of the folder under the cursor like that of a file', () => {
    const cursor = { change: 1, changeFolder: 'src/' };

    const open = listLines(BOARD.files, { cursor, focused: true, width: 36 });
    const collapsed = listLines(BOARD.files, { cursor, width: 36, collapsed: ['src/'] });

    expect(lineAt(open, 1).spans).toEqual([
      { text: '> ' + '  \u25be src/'.padEnd(34), tone: 'ink', background: 'cyan', bold: true },
    ]);

    expect(lineAt(collapsed, 1).spans).toEqual([
      { text: '>   \u25b8 src/                   3 files', tone: 'cyan', bold: true },
    ]);

    expect(open.filter(line => lineText(line).startsWith('>'))).toHaveLength(1);
  });

  it.each([
    { width: 36, text: '>   \u25b8 ..irectory/with-a-name/ 1 file' },
    { width: 20, text: '>   \u25b8 ..with-a-name/' },
    { width: 10, text: '>   \u25b8 ..e/' },
  ])('cuts the label before the count in $width columns', ({ width, text }) => {
    const path = 'a-rather-long-directory/with-a-name/';

    const lines = listLines([changedFile(`${path}a.ts`)], {
      cursor: { change: 0, changeFolder: path },
      collapsed: [path],
      width,
    });

    expect(lines.map(lineText)).toEqual([text]);
    expect(stringWidth(text)).toBeLessThanOrEqual(width);
  });
});

describe('searchSummaryLine', () => {
  it('counts the matches among all files', () => {
    expect(tonesOf(searchSummaryLine({ matches: 3, total: 52 }, 'foo', 40))).toEqual([
      ['3 of 52 files matching "foo"', 'text'],
    ]);

    expect(lineText(searchSummaryLine({ matches: 0, total: 1 }, 'foo', 40))).toBe('0 of 1 file matching "foo"');
  });

  it('is cut to the width', () => {
    expect(lineText(searchSummaryLine({ matches: 3, total: 52 }, 'a long search', 24))).toBe(
      '3 of 52 files matchin...'
    );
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
