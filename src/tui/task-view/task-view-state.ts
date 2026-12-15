import { TASK_BRIEF_FILE } from '../../tasks/task-brief.js';

/** The Context list's text when the task folder holds no files; the list is at least this wide then. */
export const NO_TASK_FILES = 'No task files yet.';

/** Scroll value that pins the viewport to the bottom, so new lines stay in view. */
export const FOLLOW = Number.POSITIVE_INFINITY;

export type ViewTab = 'overview' | 'chat' | 'brief' | 'context' | 'log';
export const VIEW_TABS: readonly ViewTab[] = ['overview', 'chat', 'brief', 'context', 'log'];

/** tabs: the tab bar. panel: inside Overview/Brief/Log, or the Context list. reader: the Context reader. input: the Chat input. */
export type FocusLevel = 'tabs' | 'panel' | 'reader' | 'input';

/** Overview cards that scroll. Artifacts moves its link selection instead. */
export type ScrollCard = 'brief' | 'decisions' | 'liveChat';

export interface ViewState {
  readonly tab: ViewTab;
  readonly focus: FocusLevel;
  /** First line shown of the current tab's scrollable text (Brief, Log, Chat history, Context reader); 0 = top, FOLLOW = bottom. */
  readonly scroll: number;
  /** Selected Overview link index. */
  readonly link: number;
  /** Selected Context entry index. */
  readonly file: number;
  /** Chat: tool runs expanded. */
  readonly toolsExpanded: boolean;
  /** First line shown of each scrollable Overview card (mouse wheel); clamped at render. */
  readonly cardScroll: Readonly<Record<ScrollCard, number>>;
}

export const INITIAL_VIEW: ViewState = {
  tab: 'overview',
  focus: 'tabs',
  scroll: 0,
  link: 0,
  file: 0,
  toolsExpanded: false,
  cardScroll: { brief: 0, decisions: FOLLOW, liveChat: FOLLOW },
};

const FIXED_LABELS: Record<Exclude<ViewTab, 'context'>, string> = {
  overview: 'Overview',
  chat: 'Chat',
  brief: 'Brief',
  log: 'Log',
};

/** 'Overview' | 'Chat' | 'Brief' | `Context (${fileCount})` | 'Log'. */
export function tabLabel(tab: ViewTab, fileCount: number): string {
  return tab === 'context' ? `Context (${fileCount})` : FIXED_LABELS[tab];
}

/** Column span of each tab label in the tab strip row: ` <label> ` with one space between. */
export interface TabCell {
  readonly tab: ViewTab;
  readonly label: string;
  readonly start: number;
  readonly width: number;
}

export function tabStripCells(fileCount: number): readonly TabCell[] {
  const cells: TabCell[] = [];
  let start = 0;
  for (const tab of VIEW_TABS) {
    const label = tabLabel(tab, fileCount);
    const width = label.length + 2;
    cells.push({ tab, label, start, width });
    start += width + 1;
  }
  return cells;
}

/** Clamps an offset to [0, max(0, lineCount - viewport)]. */
export function clampScroll(offset: number, lineCount: number, viewport: number): number {
  return Math.min(Math.max(offset, 0), Math.max(0, lineCount - viewport));
}

/** Clamps `file` to the current file list (files may disappear between polls); with none left the reader yields to the list. */
export function resolveView(state: ViewState, fileCount: number): ViewState {
  const file = Math.min(state.file, Math.max(fileCount - 1, 0));
  const focus = fileCount === 0 && state.focus === 'reader' ? 'panel' : state.focus;
  return file === state.file && focus === state.focus ? state : { ...state, file, focus };
}

/** brief.md -> Brief tab; another existing file -> Context tab with that file selected, focus 'panel', scroll 0; else unchanged. */
export function showFile(state: ViewState, files: readonly string[], file: string | undefined): ViewState {
  if (file === undefined || !files.includes(file)) {
    return state;
  }
  if (file === TASK_BRIEF_FILE) {
    return { ...state, tab: 'brief', focus: 'panel', scroll: 0 };
  }
  return { ...state, tab: 'context', focus: 'panel', file: files.indexOf(file), scroll: 0 };
}
