import type { ChangedFile } from '../../../git/change-set.js';

import { clampIndex } from '../../clamp.js';
import { CHANGE_LINE_CAP, DIFF_START, type ViewState } from '../task-view-state.js';
import { diffRowCount, shownHunkRows } from './diff-lines.js';
import { type DiffWindow, hunkOnScreen, scrollToHunk, stepHunk } from './hunk-selection.js';

/** Finds the selected file again by path, else the nearest one; with no files left the diff and the input yield to the list. */
export function resolveChange(state: ViewState, files: readonly ChangedFile[]): ViewState {
  const pinned = files.findIndex(file => file.path === state.changePath);
  const change = pinned < 0 ? clampIndex(state.change, files.length) : pinned;
  const file = files[change];
  if (file === undefined) {
    return state.focus === 'tabs' ? state : { ...state, focus: 'panel' };
  }

  const diff = pinned < 0 && state.changePath !== undefined ? { ...state, ...DIFF_START } : state;
  const hunk = clampIndex(diff.hunk, shownHunkRows(file, diff.diffLimit).length);

  return { ...diff, change, changePath: file.path, hunk };
}

/** Selects a changed file at the top of its diff; the diff stays where it is when the file is selected already. */
export function selectChange(state: ViewState, index: number, paths: readonly string[]): ViewState {
  const change = clampIndex(index, paths.length);

  return change === state.change ? state : { ...state, ...DIFF_START, change, changePath: paths[change] };
}

/** The selection after a scroll: a message must name lines the user can see. */
export function followHunk(state: ViewState, window: DiffWindow): ViewState {
  return { ...state, hunk: hunkOnScreen(state.hunk, state.scroll, window) };
}

export function moveHunk(state: ViewState, delta: -1 | 1, window: DiffWindow): ViewState {
  const hunk = stepHunk(state.hunk, delta, window);

  return { ...state, hunk, scroll: scrollToHunk(hunk, state.scroll, window) };
}

export function showMoreDiff(state: ViewState, file: ChangedFile): ViewState {
  return state.diffLimit >= diffRowCount(file) ? state : { ...state, diffLimit: state.diffLimit + CHANGE_LINE_CAP };
}

/** Focuses the message input. `window` is the diff with the input open, which covers its last rows. */
export function openFileChat(state: ViewState, window: DiffWindow): ViewState {
  return { ...state, focus: 'input', scroll: scrollToHunk(state.hunk, state.scroll, window) };
}
