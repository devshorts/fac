import { describe, expect, it } from 'vitest';

import { addedFile, changedFile, changedHunk } from '../../../testing/changed-file-fixtures.js';
import { CHANGE_LINE_CAP, INITIAL_VIEW, type ViewState } from '../task-view-state.js';
import { changeTreeRows } from './change-tree.js';
import {
  moveHunk,
  openFileChat,
  resolveChange,
  resolveCursor,
  searchChanges,
  selectRow,
  showMoreDiff,
  toggleFolder,
} from './files-transitions.js';

function at(overrides: Partial<ViewState>): ViewState {
  return { ...INITIAL_VIEW, tab: 'files', ...overrides };
}

const FILES = [changedFile('a.ts'), changedFile('b.ts'), changedFile('c.ts')];

describe('resolveChange', () => {
  it('names the selected file, so a reload can find it again', () => {
    expect(resolveChange(at({}), FILES)).toMatchObject({ change: 0, changePath: 'a.ts' });
  });

  it('keeps the file selected by path, with its scroll and hunk, when the list grows before it', () => {
    const state = at({ focus: 'reader', change: 1, changePath: 'b.ts', scroll: 4 });

    const resolved = resolveChange(state, [changedFile('a-new.ts'), ...FILES]);

    expect(resolved).toMatchObject({ change: 2, changePath: 'b.ts', scroll: 4, focus: 'reader' });
  });

  it('falls back to the nearest file, at the top of its diff, when the file is gone', () => {
    const state = at({ change: 2, changePath: 'c.ts', scroll: 4, hunk: 1, diffLimit: 1000 });

    expect(resolveChange(state, FILES.slice(0, 2))).toMatchObject({
      change: 1,
      changePath: 'b.ts',
      scroll: 0,
      hunk: 0,
      diffLimit: CHANGE_LINE_CAP,
    });
  });

  it('falls back to the last hunk when the selected one is gone', () => {
    expect(resolveChange(at({ changePath: 'a.ts', hunk: 5 }), FILES).hunk).toBe(0);
  });

  it.each(['reader', 'input'] as const)(
    'moves focus from the %s to the list when no files remain, and remembers the file',
    focus => {
      expect(resolveChange(at({ focus, changePath: 'b.ts' }), [])).toMatchObject({
        focus: 'panel',
        changePath: 'b.ts',
      });
    }
  );
});

describe('the cursor of the tree', () => {
  const TREE = [changedFile('lib/one.ts'), changedFile('src/a/two.ts'), changedFile('src/b/three.ts')];
  const ON_TWO = at({ change: 1, changePath: 'src/a/two.ts', scroll: 4, hunk: 1, diffLimit: 1000 });
  const DIFF_OF_TWO = { change: 1, changePath: 'src/a/two.ts', scroll: 4, hunk: 1, diffLimit: 1000 };

  function resolved(state: ViewState, files = TREE): ViewState {
    return resolveCursor(state, changeTreeRows(files, state));
  }

  it('stays on a folder with the diff of the selected file where it was', () => {
    const [folder] = changeTreeRows(TREE, INITIAL_VIEW);
    expect(folder).toMatchObject({ path: 'lib/' });

    const state = folder === undefined ? ON_TWO : selectRow(ON_TWO, folder);

    expect(resolved(state)).toEqual({ ...ON_TWO, changeFolder: 'lib/' });
  });

  it('starts another file at the top of its diff, and returns to the selected one where it was', () => {
    const rows = changeTreeRows(TREE, INITIAL_VIEW);
    const onFolder = { ...ON_TWO, changeFolder: 'src/' };
    const select = (index: number) => rows.filter(row => row.kind === 'file' && row.index === index);

    expect(select(1).map(row => selectRow(onFolder, row))).toEqual([ON_TWO]);

    expect(select(2).map(row => selectRow(onFolder, row))).toEqual([
      { ...ON_TWO, change: 2, changePath: 'src/b/three.ts', scroll: 0, hunk: 0, diffLimit: CHANGE_LINE_CAP },
    ]);
  });

  it('moves from a file to the collapsed folder that hides it, and back once it opens', () => {
    const hidden = resolved(toggleFolder(ON_TWO, 'src/'));
    expect(hidden).toMatchObject({ ...DIFF_OF_TWO, changeFolder: 'src/' });

    const opened = resolved(toggleFolder(hidden, 'src/'));
    expect(opened).toMatchObject({ ...DIFF_OF_TWO, changeFolder: 'src/' });
    expect([...opened.collapsed]).toEqual([]);
  });

  it('stays on the selected file while it matches, else moves to the first match', () => {
    expect(resolved(searchChanges(ON_TWO, ' TWO '))).toEqual({ ...ON_TWO, changeSearch: 'TWO' });

    expect(resolved(searchChanges(ON_TWO, 'three'))).toMatchObject({
      change: 2,
      changePath: 'src/b/three.ts',
      scroll: 0,
    });
  });

  it('keeps the selection when nothing matches and after the search is cleared', () => {
    const unmatched = searchChanges(ON_TWO, 'zebra');
    expect(resolved(unmatched)).toBe(unmatched);

    expect(resolved(searchChanges(unmatched, ''))).toEqual(ON_TWO);
  });

  it('leaves a folder for the matches of a search, and keeps the folder collapsed', () => {
    const collapsed = resolved(toggleFolder(ON_TWO, 'src/'));

    const searching = resolved(searchChanges(collapsed, 'two'));
    expect(searching).toMatchObject({ ...DIFF_OF_TWO, changeFolder: undefined });

    expect(resolved(searchChanges(searching, ''))).toMatchObject({ ...DIFF_OF_TWO, changeFolder: 'src/' });
  });

  it('follows a folder that a reload joins with its only child', () => {
    const state = { ...ON_TWO, changeFolder: 'src/' };

    expect(resolved(state, TREE.slice(0, 2)).changeFolder).toBe('src/a/');
  });

  it('keeps the state with no files', () => {
    expect(resolved(ON_TWO, [])).toBe(ON_TWO);
  });
});

describe('moveHunk', () => {
  const context = { hunkRows: [0, 6, 20], lineCount: 30, viewport: 10 };

  it('selects the next hunk and puts its header on the top row', () => {
    expect(moveHunk(at({}), 1, context)).toMatchObject({ hunk: 1, scroll: 6 });
  });

  it('stops at the first and the last hunk', () => {
    expect(moveHunk(at({}), -1, context)).toMatchObject({ hunk: 0, scroll: 0 });
    expect(moveHunk(at({ hunk: 2, scroll: 20 }), 1, context)).toMatchObject({ hunk: 2, scroll: 20 });
  });
});

describe('showMoreDiff', () => {
  it('raises the limit and keeps the scroll while the diff is cut', () => {
    const state = at({ scroll: 490 });

    expect(showMoreDiff(state, addedFile('long.txt', 900))).toEqual({ ...state, diffLimit: 1000 });
  });

  it('does nothing when the whole diff shows', () => {
    const state = at({ scroll: 2 });

    expect(showMoreDiff(state, addedFile('short.txt', 20))).toBe(state);
  });
});

describe('openFileChat', () => {
  it('focuses the input and keeps a hunk that still fits above it', () => {
    const context = { hunkRows: [0, 4], lineCount: 8, viewport: 4 };

    expect(openFileChat(at({ focus: 'reader' }), context)).toMatchObject({ focus: 'input', hunk: 0, scroll: 0 });
  });

  it('scrolls to the selected hunk when the input would cover it', () => {
    const context = { hunkRows: [0, 4, 8], lineCount: 20, viewport: 4 };

    expect(openFileChat(at({ focus: 'reader', hunk: 1, scroll: 0 }), context)).toMatchObject({
      focus: 'input',
      hunk: 1,
      scroll: 4,
    });
  });

  it('works for a file with two hunks read from the list', () => {
    const file = changedFile('a.ts', {
      hunks: [changedHunk({ start: 1, lines: ['+a'] }), changedHunk({ start: 9, lines: ['+b'] })],
    });

    const state = resolveChange(at({ hunk: 1 }), [file]);

    expect(openFileChat({ ...state, focus: 'panel' }, { hunkRows: [0, 2], lineCount: 4, viewport: 2 })).toMatchObject({
      hunk: 1,
      scroll: 2,
    });
  });
});
