import { describe, expect, it } from 'vitest';

import { changedFile } from '../../../testing/changed-file-fixtures.js';
import { INITIAL_VIEW, type ViewState } from '../task-view-state.js';
import { type ChangeTreeRow, changeTreeRows, changeTreeWindow, cursorIndex } from './change-tree.js';

function filesAt(...paths: string[]) {
  return paths.map(path => changedFile(path));
}

function rowsOf(paths: readonly string[], view: Partial<ViewState> = {}) {
  return changeTreeRows(filesAt(...paths), { ...INITIAL_VIEW, ...view });
}

/** [depth, directory label] or [depth, file path, file index] */
function shape(rows: readonly ChangeTreeRow[]) {
  return rows.map(row => (row.kind === 'directory' ? [row.depth, row.label] : [row.depth, row.file.path, row.index]));
}

describe('changeTreeRows', () => {
  it('lists each directory once above its files', () => {
    expect(shape(rowsOf(['src/engine/a.ts', 'src/testing/b.ts', 'src/testing/c.ts']))).toEqual([
      [0, 'src/'],
      [1, 'engine/'],
      [2, 'src/engine/a.ts', 0],
      [1, 'testing/'],
      [2, 'src/testing/b.ts', 1],
      [2, 'src/testing/c.ts', 2],
    ]);
  });

  it('joins a chain of single-child directories on one row', () => {
    expect(shape(rowsOf(['src/tui/task-view/files/x.ts']))).toEqual([
      [0, 'src/tui/task-view/files/'],
      [1, 'src/tui/task-view/files/x.ts', 0],
    ]);

    expect(shape(rowsOf(['src/tui/a.ts', 'src/tui/task-view/files/x.ts']))).toEqual([
      [0, 'src/tui/'],
      [1, 'src/tui/a.ts', 0],
      [1, 'task-view/files/'],
      [2, 'src/tui/task-view/files/x.ts', 1],
    ]);
  });

  it('puts root files at depth 0 without a directory row', () => {
    expect(shape(rowsOf(['a.txt', 'src/b.ts', 'z.txt']))).toEqual([
      [0, 'a.txt', 0],
      [0, 'src/'],
      [1, 'src/b.ts', 1],
      [0, 'z.txt', 2],
    ]);
  });

  it('keeps a deleted file apart from the directory that took its name', () => {
    expect(shape(rowsOf(['foo', 'foo/bar']))).toEqual([
      [0, 'foo', 0],
      [0, 'foo/'],
      [1, 'foo/bar', 1],
    ]);
  });

  it('has no rows for no files', () => {
    expect(rowsOf([])).toEqual([]);
  });
});

describe('changeTreeRows with collapsed folders', () => {
  const NESTED = ['lib/one.ts', 'src/a/two.ts', 'src/a/x/deep.ts', 'src/b/three.ts', 'z.ts'];

  it('hides everything below a collapsed folder and counts its files', () => {
    const rows = rowsOf(NESTED, { collapsed: new Set(['src/']) });

    expect(shape(rows)).toEqual([
      [0, 'lib/'],
      [1, 'lib/one.ts', 0],
      [0, 'src/'],
      [0, 'z.ts', 4],
    ]);

    expect(rows[2]).toMatchObject({ path: 'src/', fileCount: 3, collapsed: true });
    expect(rows[0]).toMatchObject({ path: 'lib/', fileCount: 1, collapsed: false });
  });

  it('names a nested folder by its full path and keeps it collapsed under an open parent', () => {
    const rows = rowsOf(NESTED, { collapsed: new Set(['src/a/']) });

    expect(shape(rows).slice(2, 6)).toEqual([
      [0, 'src/'],
      [1, 'a/'],
      [1, 'b/'],
      [2, 'src/b/three.ts', 3],
    ]);

    expect(rows[3]).toMatchObject({ path: 'src/a/', fileCount: 2, collapsed: true });
  });

  it('collapses joined directories as one row', () => {
    const rows = rowsOf(['src/tui/a.ts', 'src/tui/b.ts'], { collapsed: new Set(['src/tui/']) });

    expect(rows).toEqual([
      { kind: 'directory', depth: 0, label: 'src/tui/', path: 'src/tui/', fileCount: 2, collapsed: true },
    ]);
  });
});

describe('changeTreeRows with a search', () => {
  const PATHS = ['lib/abc.ts', 'lib/a.c.ts', 'src/a/Foo.ts', 'src/b/bar.ts', 'src/foo/x.ts'];

  it.each([
    {
      name: 'text in another case with spaces around it',
      text: '  fOO ',
      rows: [
        [0, 'src/'],
        [1, 'a/'],
        [2, 'src/a/Foo.ts', 2],
        [1, 'foo/'],
        [2, 'src/foo/x.ts', 4],
      ],
    },
    {
      name: 'a literal dot',
      text: 'a.c',
      rows: [
        [0, 'lib/'],
        [1, 'lib/a.c.ts', 1],
      ],
    },
    { name: 'nothing for a regex that would match all', text: '.*', rows: [] },
    {
      name: 'the directory part of the path',
      text: 'src/b',
      rows: [
        [0, 'src/b/'],
        [1, 'src/b/bar.ts', 3],
      ],
    },
  ])('matches $name, under folders collapsed or not', ({ text, rows }) => {
    const collapsed = new Set(['lib/', 'src/', 'src/a/', 'src/b/', 'src/foo/']);

    expect(shape(rowsOf(PATHS, { changeSearch: text }))).toEqual(rows);
    expect(shape(rowsOf(PATHS, { changeSearch: text, collapsed }))).toEqual(rows);
  });

  it('counts only the matches of a folder and shows it expanded', () => {
    const rows = rowsOf(PATHS, { changeSearch: 'foo', collapsed: new Set(['src/']) });

    expect(rows[0]).toMatchObject({ path: 'src/', fileCount: 2, collapsed: false });
  });
});

describe('cursorIndex', () => {
  const PATHS = ['lib/one.ts', 'src/a/two.ts', 'src/b/three.ts'];

  it.each<{ name: string; state: Partial<ViewState>; collapsed?: string[]; row: number | undefined }>([
    { name: 'the selected file', state: { change: 1, changePath: 'src/a/two.ts' }, row: 4 },
    { name: 'a folder before the selected file', state: { changeFolder: 'src/a/', change: 0 }, row: 3 },
    { name: 'the nearest folder above one that is gone', state: { changeFolder: 'src/gone/deep/' }, row: 2 },
    {
      name: 'the collapsed folder that hides the file',
      state: { change: 2, changePath: 'src/b/three.ts' },
      collapsed: ['src/'],
      row: 2,
    },
    {
      name: 'the file for a folder that is gone with its parents',
      state: { changeFolder: 'docs/', change: 1, changePath: 'src/a/two.ts' },
      row: 4,
    },
  ])('finds $name', ({ state, collapsed = [], row }) => {
    const rows = rowsOf(PATHS, { collapsed: new Set(collapsed) });

    expect(cursorIndex(rows, { ...INITIAL_VIEW, ...state })).toBe(row);
  });

  it('is the first matching file when a search hides the selected one', () => {
    const rows = rowsOf(PATHS, { changeSearch: 'src' });

    expect(cursorIndex(rows, { ...INITIAL_VIEW, change: 0, changePath: 'lib/one.ts' })).toBe(2);
  });

  it('is undefined with no rows', () => {
    expect(cursorIndex([], INITIAL_VIEW)).toBeUndefined();
  });
});

describe('changeTreeWindow', () => {
  const ROWS = rowsOf(['lib/a.ts', 'src/b.ts', 'src/c.ts']);

  function windowAt(cursor: number | undefined, height: number) {
    return changeTreeWindow(ROWS, cursor, height).map(line => line.index);
  }

  it('keeps the window at the top while the cursor fits', () => {
    expect(windowAt(1, 3)).toEqual([0, 1, 2]);
  });

  it('scrolls so the row under the cursor is the last line', () => {
    expect(windowAt(3, 2)).toEqual([2, 3]);
    expect(windowAt(2, 2)).toEqual([1, 2]);
  });

  it('shows nothing in a window with no lines', () => {
    expect(windowAt(0, 0)).toEqual([]);
  });
});
