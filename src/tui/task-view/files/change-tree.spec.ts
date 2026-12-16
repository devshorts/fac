import { describe, expect, it } from 'vitest';

import { changedFile } from '../../../testing/changed-file-fixtures.js';
import { type ChangeTreeRow, changeTreeRows, changeTreeWindow } from './change-tree.js';

function filesAt(...paths: string[]) {
  return paths.map(path => changedFile(path));
}

/** [depth, directory label] or [depth, file path, file index] */
function shape(rows: readonly ChangeTreeRow[]) {
  return rows.map(row => (row.kind === 'directory' ? [row.depth, row.label] : [row.depth, row.file.path, row.index]));
}

describe('changeTreeRows', () => {
  it('lists each directory once above its files', () => {
    expect(shape(changeTreeRows(filesAt('src/engine/a.ts', 'src/testing/b.ts', 'src/testing/c.ts')))).toEqual([
      [0, 'src/'],
      [1, 'engine/'],
      [2, 'src/engine/a.ts', 0],
      [1, 'testing/'],
      [2, 'src/testing/b.ts', 1],
      [2, 'src/testing/c.ts', 2],
    ]);
  });

  it('joins a chain of single-child directories on one row', () => {
    expect(shape(changeTreeRows(filesAt('src/tui/task-view/files/x.ts')))).toEqual([
      [0, 'src/tui/task-view/files/'],
      [1, 'src/tui/task-view/files/x.ts', 0],
    ]);

    expect(shape(changeTreeRows(filesAt('src/tui/a.ts', 'src/tui/task-view/files/x.ts')))).toEqual([
      [0, 'src/tui/'],
      [1, 'src/tui/a.ts', 0],
      [1, 'task-view/files/'],
      [2, 'src/tui/task-view/files/x.ts', 1],
    ]);
  });

  it('puts root files at depth 0 without a directory row', () => {
    expect(shape(changeTreeRows(filesAt('a.txt', 'src/b.ts', 'z.txt')))).toEqual([
      [0, 'a.txt', 0],
      [0, 'src/'],
      [1, 'src/b.ts', 1],
      [0, 'z.txt', 2],
    ]);
  });

  it('keeps a deleted file apart from the directory that took its name', () => {
    expect(shape(changeTreeRows(filesAt('foo', 'foo/bar')))).toEqual([
      [0, 'foo', 0],
      [0, 'foo/'],
      [1, 'foo/bar', 1],
    ]);
  });

  it('has no rows for no files', () => {
    expect(changeTreeRows([])).toEqual([]);
  });
});

describe('changeTreeWindow', () => {
  const FILES = filesAt('lib/a.ts', 'src/b.ts', 'src/c.ts');

  it('keeps the window at the top while the selected file fits', () => {
    expect(shape(changeTreeWindow(FILES, 0, 3))).toEqual([
      [0, 'lib/'],
      [1, 'lib/a.ts', 0],
      [0, 'src/'],
    ]);
  });

  it('scrolls so the selected file is the last line when directories push it below the window', () => {
    expect(shape(changeTreeWindow(FILES, 1, 2))).toEqual([
      [0, 'src/'],
      [1, 'src/b.ts', 1],
    ]);
  });

  it('shows nothing in a window with no lines', () => {
    expect(changeTreeWindow(FILES, 0, 0)).toEqual([]);
  });
});
