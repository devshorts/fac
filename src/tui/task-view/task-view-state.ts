import type { ChangedHunk } from '../../git/change-set.js';
import type { WidgetId } from '../layout/widget-catalog.js';

import { TASK_BRIEF_FILE } from '../../tasks/task-brief.js';
import { type OverviewCard, perCard } from './overview-card-specs.js';

/** The Context list's text when the task folder holds no files; the list is at least this wide then. */
export const NO_TASK_FILES = 'No task files yet.';

/** Scroll value that pins the viewport to the bottom, so new lines stay in view. */
export const FOLLOW = Number.POSITIVE_INFINITY;

/** The views that each fill a pane of a tab, by widget id. */
export const SINGLE_VIEWS = [
  'chat',
  'brief',
  'context',
  'files',
  'log',
  'timing',
] as const satisfies readonly WidgetId[];
export type SingleView = (typeof SINGLE_VIEWS)[number];

/** The label of the tab that holds the gate questions. */
export const GATE_TAB_LABEL = 'Input';

/**
 * The view that has the keys. The layout's tree says which tab holds it, but for 'gate', whose tab exists only while
 * the task has a valid gate.
 */
export type ViewTab = SingleView | 'gate' | 'overview';

/** Diff rows the Files tab shows at first, and how many more each "show more" adds. */
export const CHANGE_LINE_CAP = 500;

/**
 * tabs: the tab bar. panel: inside Overview/Brief/Log/Timing, the Context or Files list, or the gate's options. reader: the
 * Context reader or the Files diff. input: the Chat input, the Files message input or the prompt under the gate questions.
 */
export type FocusLevel = 'input' | 'panel' | 'reader' | 'tabs';

export interface ViewState {
  readonly tab: ViewTab;
  readonly focus: FocusLevel;
  /** First line shown of the scrollable text of `tab` (Brief, Log, Timing, Chat history, Context reader, Files diff); 0 = top, FOLLOW = bottom. */
  readonly scroll: number;
  /** `scroll` of the other views of the shown tab, kept while they do not have the keys; the entry for `tab` is ignored. */
  readonly parked: Readonly<Partial<Record<SingleView, number>>>;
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
  /** Files: path of the folder under the cursor, ending in `/`; undefined while the cursor is on the selected file. */
  readonly changeFolder: string | undefined;
  /** Files: paths of the collapsed folders. */
  readonly collapsed: ReadonlySet<string>;
  /** Files: trimmed search text; '' for none. */
  readonly changeSearch: string;
  /** Files: index of the selected hunk. */
  readonly hunk: number;
  /** Files: the selected hunk as last shown, so a reload finds it again; undefined until a frame resolves `hunk`. */
  readonly pinnedHunk: ChangedHunk | undefined;
  /** Files: diff rows shown of the selected file. */
  readonly diffLimit: number;
  /** Timing: trimmed search text; '' for none. */
  readonly timingSearch: string;
  /** Chat: tool runs expanded. */
  readonly toolsExpanded: boolean;
  /**
   * First line shown of each Overview card, FOLLOW = bottom; clamped at render. undefined: the user has not scrolled the
   * card yet. Links follows its selected link while it has links.
   */
  readonly cardScroll: Readonly<Record<OverviewCard, number | undefined>>;
}

/** The diff at its top: first row, first hunk, the line cap back in place. */
export const DIFF_START: Pick<ViewState, 'diffLimit' | 'hunk' | 'pinnedHunk' | 'scroll'> = {
  scroll: 0,
  hunk: 0,
  pinnedHunk: undefined,
  diffLimit: CHANGE_LINE_CAP,
};

export const INITIAL_VIEW: ViewState = {
  tab: 'overview',
  focus: 'tabs',
  scroll: 0,
  parked: {},
  card: 'stageTimes',
  link: 0,
  file: 0,
  change: 0,
  changePath: undefined,
  changeFolder: undefined,
  collapsed: new Set(),
  changeSearch: '',
  hunk: 0,
  pinnedHunk: undefined,
  diffLimit: CHANGE_LINE_CAP,
  timingSearch: '',
  toolsExpanded: false,
  cardScroll: perCard(({ follows }) => (follows ? FOLLOW : undefined)),
};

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
