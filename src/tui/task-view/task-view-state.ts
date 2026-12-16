import { TASK_BRIEF_FILE } from '../../tasks/task-brief.js';
import { OVERVIEW_CARD_SPECS, type OverviewCard, perCard } from './overview-card-specs.js';

/** The Context list's text when the task folder holds no files; the list is at least this wide then. */
export const NO_TASK_FILES = 'No task files yet.';

/** Scroll value that pins the viewport to the bottom, so new lines stay in view. */
export const FOLLOW = Number.POSITIVE_INFINITY;

export type ViewTab = 'brief' | 'chat' | 'context' | 'files' | 'log' | 'overview';
export const VIEW_TABS: readonly ViewTab[] = ['overview', 'chat', 'brief', 'context', 'files', 'log'];

/** Diff rows the Files tab shows at first, and how many more each "show more" adds. */
export const CHANGE_LINE_CAP = 500;

/**
 * tabs: the tab bar. panel: inside Overview/Brief/Log, or the Context or Files list. reader: the Context reader or the
 * Files diff. input: the Chat input or the Files message input.
 */
export type FocusLevel = 'input' | 'panel' | 'reader' | 'tabs';

/** In the order next-card visits them; going into the tab focuses the first. */
export const OVERVIEW_CARDS: readonly OverviewCard[] = OVERVIEW_CARD_SPECS.map(({ id }) => id);
export const FIRST_OVERVIEW_CARD: OverviewCard = OVERVIEW_CARD_SPECS[0].id;

export interface ViewState {
  readonly tab: ViewTab;
  readonly focus: FocusLevel;
  /** First line shown of the current tab's scrollable text (Brief, Log, Chat history, Context reader, Files diff); 0 = top, FOLLOW = bottom. */
  readonly scroll: number;
  /** Overview: the card the panel focus is on; see focusedCard. */
  readonly card: OverviewCard;
  /** Selected Overview link index. */
  readonly link: number;
  /** Selected Context entry index. */
  readonly file: number;
  /** Files: index of the selected changed file. */
  readonly change: number;
  /** Files: path of the selected changed file, so it stays selected when a reload moves it; undefined before the first read. */
  readonly changePath: string | undefined;
  /** Files: index of the selected hunk. */
  readonly hunk: number;
  /** Files: diff rows shown of the selected file. */
  readonly diffLimit: number;
  /** Chat: tool runs expanded. */
  readonly toolsExpanded: boolean;
  /**
   * First line shown of each Overview card, FOLLOW = bottom; clamped at render. undefined: the user has not scrolled the
   * card yet. Links follows its selected link while it has links.
   */
  readonly cardScroll: Readonly<Record<OverviewCard, number | undefined>>;
}

/** The diff at its top: first row, first hunk, the line cap back in place. */
export const DIFF_START: Pick<ViewState, 'diffLimit' | 'hunk' | 'scroll'> = {
  scroll: 0,
  hunk: 0,
  diffLimit: CHANGE_LINE_CAP,
};

export const INITIAL_VIEW: ViewState = {
  tab: 'overview',
  focus: 'tabs',
  scroll: 0,
  card: FIRST_OVERVIEW_CARD,
  link: 0,
  file: 0,
  change: 0,
  changePath: undefined,
  hunk: 0,
  diffLimit: CHANGE_LINE_CAP,
  toolsExpanded: false,
  cardScroll: perCard(({ follows }) => (follows ? FOLLOW : undefined)),
};

const FIXED_LABELS: Record<Exclude<ViewTab, 'context'>, string> = {
  overview: 'Overview',
  chat: 'Chat',
  brief: 'Brief',
  files: 'Files',
  log: 'Log',
};

/** 'Overview' | 'Chat' | 'Brief' | `Context (${fileCount})` | 'Files' | 'Log'. */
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

/** The Overview card that has the focus; undefined on the tab bar and on every other tab. */
export function focusedCard(state: Pick<ViewState, 'card' | 'focus' | 'tab'>): OverviewCard | undefined {
  return state.tab === 'overview' && state.focus === 'panel' ? state.card : undefined;
}

/** Clamps an offset to [0, max(0, lineCount - viewport)]. */
export function clampScroll(offset: number, lineCount: number, viewport: number): number {
  return Math.min(Math.max(offset, 0), Math.max(0, lineCount - viewport));
}

/** Clamps `file` to the current task files (files may disappear between polls); with none left the Context reader yields to the list. */
export function resolveView(state: ViewState, fileCount: number): ViewState {
  const file = Math.min(state.file, Math.max(fileCount - 1, 0));
  const readerGone = fileCount === 0 && state.tab === 'context' && state.focus === 'reader';
  const focus = readerGone ? 'panel' : state.focus;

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

/** The task file on screen: the brief on the Brief tab, the selected file on Context; undefined elsewhere or when it is gone. */
export function shownFile(state: Pick<ViewState, 'file' | 'tab'>, files: readonly string[]): string | undefined {
  if (state.tab === 'brief') {
    return files.includes(TASK_BRIEF_FILE) ? TASK_BRIEF_FILE : undefined;
  }

  return state.tab === 'context' ? files[state.file] : undefined;
}

/** The state to draw while a prompt scrolls the shown file: on Context the reader has the focus; other tabs are unchanged. */
export function withReaderFocused(state: ViewState): ViewState {
  return state.tab === 'context' ? { ...state, focus: 'reader' } : state;
}
