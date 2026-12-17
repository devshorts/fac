import type { ChangedFile } from '../../../git/change-set.js';

import { clampIndex } from '../../clamp.js';
import { toggled } from '../../toggled.js';
import { CHANGE_LINE_CAP, DIFF_START, type ViewState } from '../task-view-state.js';
import { type ChangeTreeRow, cursorIndex } from './change-tree.js';
import { diffRowCount, limitShowingHunk, shownHunkRows } from './diff-lines.js';
import { type DiffWindow, findPinnedHunk, hunkOnScreen, scrollToHunk, stepHunk } from './hunk-selection.js';

/**
 * Finds the selected file again by path, else the nearest one, and the selected hunk by its lines, else by its index;
 * with no files left the diff and the input yield to the list.
 */
export function resolveChange(state: ViewState, files: readonly ChangedFile[]): ViewState {
  const pinned = files.findIndex(file => file.path === state.changePath);
  const change = pinned < 0 ? clampIndex(state.change, files.length) : pinned;
  const file = files[change];
  if (file === undefined) {
    return state.focus === 'tabs' ? state : { ...state, focus: 'panel' };
  }

  const diff = pinned < 0 && state.changePath !== undefined ? { ...state, ...DIFF_START } : state;
  const { hunk, diffLimit } = resolveHunk(diff, file);

  return { ...diff, change, changePath: file.path, hunk, diffLimit, pinnedHunk: file.hunks[hunk] };
}

function resolveHunk(
  { hunk, pinnedHunk, diffLimit }: Pick<ViewState, 'diffLimit' | 'hunk' | 'pinnedHunk'>,
  file: ChangedFile
): Pick<ViewState, 'diffLimit' | 'hunk'> {
  const found = pinnedHunk && findPinnedHunk(file.hunks, pinnedHunk);

  return found === undefined
    ? { hunk: clampIndex(hunk, shownHunkRows(file, diffLimit).length), diffLimit }
    : { hunk: found, diffLimit: limitShowingHunk(file, found, diffLimit) };
}

/** What App keeps of the Files selection after a frame; `stored` itself when nothing differs. */
export function rememberChange(
  stored: ViewState,
  { placed, shown }: { readonly placed: ViewState; readonly shown: ViewState }
): ViewState {
  const isSameFile = shown.changePath === stored.changePath;
  if (placed === stored) {
    return isSameFile && shown.pinnedHunk === stored.pinnedHunk ? stored : shown;
  }
  const { change, changePath } = shown;

  return isSameFile ? stored : { ...stored, change, changePath, pinnedHunk: undefined };
}

/**
 * Puts the cursor on a row. A folder leaves the selected file and its diff alone; another file starts at the top of its
 * diff.
 */
export function selectRow(state: ViewState, row: ChangeTreeRow): ViewState {
  if (row.kind === 'directory') {
    return { ...state, changeFolder: row.path };
  }
  const onFile = { ...state, changeFolder: undefined };

  return row.index === state.change
    ? onFile
    : { ...onFile, ...DIFF_START, change: row.index, changePath: row.file.path };
}

/** The state with the cursor on a row that shows, whatever a reload, a collapse or a search did to the rows. */
export function resolveCursor(state: ViewState, rows: readonly ChangeTreeRow[]): ViewState {
  const row = rows[cursorIndex(rows, state) ?? 0];

  return row === undefined ? state : selectRow(state, row);
}

/** Collapses the folder, or expands it. */
export function toggleFolder(state: ViewState, path: string): ViewState {
  return { ...state, collapsed: toggled(state.collapsed, path) };
}

/** Filters the tree by path. Text takes the cursor off a folder, so that resolveCursor finds a match. */
export function searchChanges(state: ViewState, text: string): ViewState {
  const changeSearch = text.trim();

  return { ...state, changeSearch, changeFolder: changeSearch === '' ? state.changeFolder : undefined };
}

/** Selects a hunk by index and drops the pin, which the next frame sets; the state itself when already selected. */
export function selectHunk(state: ViewState, hunk: number): ViewState {
  return hunk === state.hunk ? state : { ...state, hunk, pinnedHunk: undefined };
}

/** The selection after a scroll: a message must name lines the user can see. */
export function followHunk(state: ViewState, window: DiffWindow): ViewState {
  return selectHunk(state, hunkOnScreen(state.hunk, state.scroll, window));
}

export function moveHunk(state: ViewState, delta: -1 | 1, window: DiffWindow): ViewState {
  const hunk = stepHunk(state.hunk, delta, window);

  return { ...selectHunk(state, hunk), scroll: scrollToHunk(hunk, state.scroll, window) };
}

export function showMoreDiff(state: ViewState, file: ChangedFile): ViewState {
  return state.diffLimit >= diffRowCount(file) ? state : { ...state, diffLimit: state.diffLimit + CHANGE_LINE_CAP };
}

/** Focuses the message input. `window` is the diff with the input open, which covers its last rows. */
export function openFileChat(state: ViewState, window: DiffWindow): ViewState {
  return { ...state, focus: 'input', scroll: scrollToHunk(state.hunk, state.scroll, window) };
}
