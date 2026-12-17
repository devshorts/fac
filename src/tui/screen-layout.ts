import { clamp } from './clamp.js';
import { NO_TASK_FILES, type ViewTab } from './task-view/task-view-state.js';

/** From this width the Files tab shows its diff beside the list. */
export const FILES_SIDE_BY_SIDE_MIN_COLUMNS = 100;
/** From this many terminal rows the dashboard shows the detail under the list; a shorter one shows only the list. */
export const DASHBOARD_STACK_MIN_ROWS = 24;
/** Outer rows the dashboard's list keeps. */
export const DASHBOARD_LIST_MIN_ROWS = 4;
/** Outer rows the dashboard's detail keeps, even when the running tasks need more. */
export const DASHBOARD_DETAIL_MIN_ROWS = 10;

/** Rows of the task view header, and so the frame row of the tab strip: title, stage strip and, when it has one, the note. */
export type HeaderRows = 2 | 3;
/** The tab strip and the rule under it. */
const TAB_STRIP_ROWS = 2;
/** Rows below every screen body: status row and footer, one row each. */
export const STATUS_ROWS = 2;
/** Rows below the dashboard's panes: the web dashboard line, the status row and the footer. */
export const DASHBOARD_CHROME_ROWS = STATUS_ROWS + 1;

/** Border (2) plus paddingX 1 on both sides. */
export const BOX_CHROME_COLUMNS = 4;
/** Top border, heading row, bottom border. */
export const CARD_CHROME_ROWS = 3;
/** Top and bottom border of a box with no heading. */
export const BOX_CHROME_ROWS = 2;
/** Rows from a card's top edge to its body: border and heading. */
export const CARD_BODY_TOP = 2;
/** Rows from a headingless box's top edge to its body: the border. */
export const PANEL_BODY_TOP = 1;
/** Columns from a box's left edge to its text: border and paddingX 1. */
export const BOX_BODY_LEFT = 2;
/** The row above an overlay's text: the graph's tab strip or a card heading. */
const OVERLAY_HEADING_ROWS = 1;
/** Text rows a message input grows to at most. */
const MAX_INPUT_TEXT_ROWS = 8;
/** The task view panel keeps at least this many rows, even when the terminal is shorter. */
const MIN_PANEL_ROWS = 5;
const MIN_DIFF_ROWS = 4;

/** Frame row where the task view panel starts, under the header and the tab strip. */
export function panelTop(headerRows: HeaderRows): number {
  return headerRows + TAB_STRIP_ROWS;
}

/** Rows outside the task view panel: header, tab strip, status row and footer. */
function viewChromeRows(headerRows: HeaderRows): number {
  return panelTop(headerRows) + STATUS_ROWS;
}

/** 0-based cells. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TerminalSize {
  readonly columns: number;
  readonly rows: number;
}

export interface DashboardLayout {
  readonly arrangement: 'list-only' | 'stacked';
  readonly list: Box;
  /** Under the list; no rows tall when only the list shows. */
  readonly detail: Box;
  /** Task rows shown: list.height - 3 (borders, "Tasks" heading). */
  readonly listRows: number;
  /** Text widths inside the boxes: width - 4 (border + paddingX 1). */
  readonly listWidth: number;
  readonly detailWidth: number;
  /** detail.height - 2, or 0 when only the list shows. */
  readonly detailRows: number;
}

export interface ContextLayout {
  readonly listOuter: number;
  readonly listRows: number;
  readonly readerWidth: number;
  readonly readerViewport: number;
}

export interface FilesLayout {
  readonly arrangement: 'side-by-side' | 'stacked';
  /** Its first inner row is the summary. */
  readonly list: Box;
  /** Its last inner rows are the status. */
  readonly diff: Box;
  /** Under the diff; undefined while the input is closed. */
  readonly input: Box | undefined;
  readonly listWidth: number;
  /** Tree rows shown: directories and files. */
  readonly listRows: number;
  readonly diffWidth: number;
  /** Diff rows shown. */
  readonly diffViewport: number;
  /** Diff rows shown once the input opens, with one status row. */
  readonly diffViewportUnderInput: number;
}

/** What takes rows from the diff on the Files tab. */
export interface FilesTabRows {
  readonly inputOpen: boolean;
  /** Rows of the status under the diff: more than one only for a wrapped error. */
  readonly statusRows: number;
}

/** Wrapped rows of each message input's draft, before any limit. */
export interface DraftRows {
  readonly chat: number;
  readonly files: number;
}

export interface TaskViewLayout {
  readonly columns: number;
  readonly headerRows: HeaderRows;
  /** taskPanelRows of the terminal; every panel box gets exactly this height. */
  readonly panelRows: number;
  /** columns - 4: Brief, Log, Chat. */
  readonly textWidth: number;
  /** panelRows - 3 (borders, position line). */
  readonly textViewport: number;
  /** Outer rows of the Chat input box. */
  readonly chatInputRows: number;
  /** panelRows - 2 (borders) - chatInputRows. */
  readonly chatViewport: number;
  readonly context: ContextLayout;
  readonly files: FilesLayout;
}

/** Frame boxes of the panes outside the Overview tab. */
export interface TaskViewPaneBoxes {
  /** The Brief, Log and Chat panel. */
  readonly panel: Box;
  /** Inside the panel, under the Chat history. */
  readonly chatInput: Box;
  readonly contextList: Box;
  readonly contextReader: Box;
}

/** Text columns inside a bordered, padded box of `outer` columns. */
export function innerWidth(outer: number): number {
  return Math.max(outer - BOX_CHROME_COLUMNS, 0);
}

/** Text rows of a message input: its draft's rows, up to 8, half of its pane and the rows the pane can spare. */
export function inputTextRows(request: {
  /** Wrapped rows of the draft. */
  draftRows: number;
  /** Rows of the pane the input sits in. */
  paneRows: number;
  /** Text rows that still leave one history or diff row. */
  spareRows: number;
}): number {
  const limit = Math.min(MAX_INPUT_TEXT_ROWS, Math.floor(request.paneRows / 2), request.spareRows);

  return clamp(request.draftRows, 1, Math.max(limit, 1));
}

/** Minimum sizes and the default divider position of a split. Sizes are outer cells along the axis it divides. */
export interface SplitSpec {
  readonly minFirst: number;
  readonly minSecond: number;
  /** Size of the first child when no ratio is set. */
  readonly defaultFirst: (total: number) => number;
}

/** first + second === total. */
export interface SplitSizes {
  readonly first: number;
  readonly second: number;
}

/** The first child's share, 0 < ratio < 1; undefined means the spec's default. */
export type SplitRatio = number | undefined;

/** Rows one split-narrow or split-widen moves the dashboard divider. */
export const SPLIT_STEP_ROWS = 2;

function clampFirst(total: number, first: number, spec: SplitSpec): number {
  return clamp(first, spec.minFirst, Math.max(total - spec.minSecond, spec.minFirst));
}

/** Clamped sizes for a ratio: the first child wins when `total` cannot hold both minimums. */
export function splitSizes(total: number, ratio: SplitRatio, spec: SplitSpec): SplitSizes {
  const requested = ratio === undefined ? spec.defaultFirst(total) : Math.round(total * ratio);
  const first = clampFirst(total, requested, spec);

  return { first, second: total - first };
}

/** The ratio that gives the first child `first` cells, clamped as splitSizes clamps. */
export function ratioForFirst(total: number, first: number, spec: SplitSpec): number {
  return clampFirst(total, first, spec) / total;
}

/** The ratio after moving the divider `delta` cells from where `ratio` puts it. */
export function nudgeSplit(request: { total: number; ratio: SplitRatio; delta: number }, spec: SplitSpec): number {
  const { total, ratio, delta } = request;

  return ratioForFirst(total, splitSizes(total, ratio, spec).first + delta, spec);
}

/** Rows the dashboard's panes share in a terminal of `rows` rows. */
export function dashboardBodyRows(rows: number): number {
  return Math.max(rows - DASHBOARD_CHROME_ROWS, 0);
}

/** Rows of the task view panel in a terminal of `rows` rows; at least MIN_PANEL_ROWS. */
export function taskPanelRows(rows: number, headerRows: HeaderRows): number {
  return Math.max(rows - viewChromeRows(headerRows), MIN_PANEL_ROWS);
}

/** The list's outer rows when the divider has not been moved. */
export function defaultListRows(bodyRows: number): number {
  return Math.round(bodyRows * 0.4);
}

/** The list stays tall enough for `runningLines` list lines, as far as the detail's minimum allows. */
export function dashboardSplitSpec(bodyRows: number, runningLines: number): SplitSpec {
  const tallestList = Math.max(bodyRows - DASHBOARD_DETAIL_MIN_ROWS, DASHBOARD_LIST_MIN_ROWS);

  return {
    minFirst: clamp(runningLines + CARD_CHROME_ROWS, DASHBOARD_LIST_MIN_ROWS, tallestList),
    minSecond: DASHBOARD_DETAIL_MIN_ROWS,
    defaultFirst: defaultListRows,
  };
}

/** What places the dashboard divider. */
export interface DashboardSplit {
  readonly ratio: SplitRatio;
  /** List lines the running tasks and the queue heading need. */
  readonly runningLines: number;
}

const DEFAULT_DASHBOARD_SPLIT: DashboardSplit = { ratio: undefined, runningLines: 0 };

/** The list above the detail, both at full width; only the list below DASHBOARD_STACK_MIN_ROWS. */
export function dashboardLayout(
  { columns, rows }: TerminalSize,
  { ratio, runningLines }: DashboardSplit = DEFAULT_DASHBOARD_SPLIT
): DashboardLayout {
  const bodyRows = dashboardBodyRows(rows);
  const stacked = rows >= DASHBOARD_STACK_MIN_ROWS;

  const { first: listHeight, second: detailHeight } = stacked
    ? splitSizes(bodyRows, ratio, dashboardSplitSpec(bodyRows, runningLines))
    : { first: bodyRows, second: 0 };

  return {
    arrangement: stacked ? 'stacked' : 'list-only',
    list: { x: 0, y: 0, width: columns, height: listHeight },
    detail: { x: 0, y: listHeight, width: columns, height: detailHeight },
    listRows: Math.max(listHeight - CARD_CHROME_ROWS, 0),
    listWidth: innerWidth(columns),
    detailWidth: innerWidth(columns),
    detailRows: Math.max(detailHeight - BOX_CHROME_ROWS, 0),
  };
}

/** The two border rows where the list's bottom edge meets the detail's top edge; undefined when only the list shows. */
export function dashboardDivider({ arrangement, list }: DashboardLayout): Box | undefined {
  return arrangement === 'stacked' ? { ...list, y: list.height - 1, height: 2 } : undefined;
}

function contextLayout(input: { columns: number; panelRows: number; fileNames: readonly string[] }): ContextLayout {
  const rows = input.fileNames.length === 0 ? [NO_TASK_FILES] : input.fileNames;
  const longest = Math.max(...rows.map(row => row.length));
  const listOuter = Math.min(Math.max(longest + 6, 16), Math.floor(input.columns / 3));

  return {
    listOuter,
    listRows: Math.max(input.panelRows - CARD_CHROME_ROWS, 0),
    readerWidth: Math.max(input.columns - listOuter - BOX_CHROME_COLUMNS, 1),
    readerViewport: Math.max(input.panelRows - CARD_CHROME_ROWS - 1, 0),
  };
}

/** Outer columns of the Files list and diff: a third of the screen for the list, within 24-48 columns. */
function filesOuterWidths(columns: number): { list: number; diff: number } {
  if (columns < FILES_SIDE_BY_SIDE_MIN_COLUMNS) {
    return { list: columns, diff: columns };
  }
  const list = clamp(Math.floor(columns / 3), 24, 48);

  return { list, diff: columns - list };
}

/** Text width of the diff card; the width its status is wrapped at before the layout is built. */
export function filesDiffWidth(columns: number): number {
  return innerWidth(filesOuterWidths(columns).diff);
}

function chatInputBoxWidth(columns: number): number {
  return innerWidth(columns);
}

/** Text columns inside the Chat input box; the width its draft is wrapped at before the layout is built. */
export function chatInputWidth(columns: number): number {
  return innerWidth(chatInputBoxWidth(columns));
}

/** Outer rows of the Chat input box. */
function chatInputOuterRows(panelRows: number, draftRows: number): number {
  const spareRows = panelRows - 2 * BOX_CHROME_ROWS - 1;

  return inputTextRows({ draftRows, paneRows: panelRows, spareRows }) + BOX_CHROME_ROWS;
}

function filesLayout(input: {
  columns: number;
  top: number;
  panelRows: number;
  tab: FilesTabRows;
  draftRows: number;
}): FilesLayout {
  const { columns, top, panelRows, tab, draftRows } = input;
  const sideBySide = columns >= FILES_SIDE_BY_SIDE_MIN_COLUMNS;
  const outer = filesOuterWidths(columns);
  const listHeight = sideBySide ? panelRows : clamp(Math.floor(panelRows / 3), 5, 9);
  const list = { x: 0, y: top, width: outer.list, height: listHeight };
  const diffTop = sideBySide ? top : top + listHeight;
  const diffRoom = sideBySide ? panelRows : panelRows - listHeight;

  const inputHeight = (statusRows: number) => {
    const spareRows = diffRoom - 2 * CARD_CHROME_ROWS - statusRows - 1;

    return inputTextRows({ draftRows, paneRows: diffRoom, spareRows }) + CARD_CHROME_ROWS;
  };

  const diffHeight = (inputRows: number) => Math.max(diffRoom - inputRows, MIN_DIFF_ROWS);
  const viewport = (height: number, statusRows: number) => Math.max(height - CARD_CHROME_ROWS - statusRows, 0);
  const openRows = inputHeight(tab.statusRows);

  const diff = {
    x: sideBySide ? outer.list : 0,
    y: diffTop,
    width: outer.diff,
    height: diffHeight(tab.inputOpen ? openRows : 0),
  };

  return {
    arrangement: sideBySide ? 'side-by-side' : 'stacked',
    list,
    diff,
    input: tab.inputOpen ? { ...diff, y: diff.y + diff.height, height: openRows } : undefined,
    listWidth: innerWidth(outer.list),
    listRows: Math.max(listHeight - CARD_CHROME_ROWS, 0),
    diffWidth: innerWidth(outer.diff),
    diffViewport: viewport(diff.height, tab.statusRows),
    diffViewportUnderInput: viewport(diffHeight(inputHeight(1)), 1),
  };
}

const CLOSED_FILES_TAB: FilesTabRows = { inputOpen: false, statusRows: 1 };
const ONE_ROW_DRAFTS: DraftRows = { chat: 1, files: 1 };

export function taskViewLayout(input: {
  rows: number;
  columns: number;
  headerRows: HeaderRows;
  fileNames: readonly string[];
  /** Absent: the input is closed and the status takes one row. */
  filesTab?: FilesTabRows | undefined;
  /** Absent: one row each. */
  inputRows?: DraftRows;
}): TaskViewLayout {
  const { columns, headerRows } = input;
  const panelRows = taskPanelRows(input.rows, headerRows);
  const draftRows = input.inputRows ?? ONE_ROW_DRAFTS;
  const chatInputRows = chatInputOuterRows(panelRows, draftRows.chat);

  return {
    columns,
    headerRows,
    panelRows,
    textWidth: innerWidth(columns),
    textViewport: panelRows - BOX_CHROME_ROWS - 1,
    chatInputRows,
    chatViewport: panelRows - BOX_CHROME_ROWS - chatInputRows,
    context: contextLayout({ columns, panelRows, fileNames: input.fileNames }),
    files: filesLayout({
      columns,
      top: panelTop(headerRows),
      panelRows,
      tab: input.filesTab ?? CLOSED_FILES_TAB,
      draftRows: draftRows.files,
    }),
  };
}

export function taskViewPaneBoxes(layout: TaskViewLayout): TaskViewPaneBoxes {
  const { columns, headerRows, panelRows, context } = layout;
  const top = panelTop(headerRows);
  const panel = { x: 0, y: top, width: columns, height: panelRows };

  const chatInput = {
    x: BOX_BODY_LEFT,
    y: top + 1 + layout.chatViewport,
    width: chatInputBoxWidth(columns),
    height: layout.chatInputRows,
  };

  return {
    panel,
    chatInput,
    contextList: { ...panel, width: context.listOuter },
    contextReader: { ...panel, x: context.listOuter, width: columns - context.listOuter },
  };
}

/** Visible lines of the tab's scrollable text: chat -> chatViewport, brief/log -> textViewport, context -> readerViewport, files -> diffViewport, overview -> 0. */
export function viewportFor(tab: ViewTab, layout: TaskViewLayout): number {
  switch (tab) {
    case 'chat':
      return layout.chatViewport;
    case 'brief':
    case 'log':
      return layout.textViewport;
    case 'context':
      return layout.context.readerViewport;
    case 'files':
      return layout.files.diffViewport;
    case 'overview':
      return 0;
  }
}

/** First visible index of a list window that keeps `selected` in view. */
export function listWindowStart(selected: number, count: number, rows: number): number {
  if (rows <= 0) {
    return 0;
  }

  return clamp(selected - rows + 1, 0, Math.max(count - rows, 0));
}

/** The items that fit in `rows` lines, scrolled so the first one `isSelected` accepts stays in view. */
export function listWindow<T>(items: readonly T[], isSelected: (item: T) => boolean, rows: number): T[] {
  const selectedLine = Math.max(items.findIndex(isSelected), 0);
  const start = listWindowStart(selectedLine, items.length, rows);

  return items.slice(start, start + Math.max(rows, 0));
}

/** The ? overlay: full width, rows - STATUS_ROWS tall; text viewport = height - 2. */
export function helpLayout(size: TerminalSize): {
  readonly box: Box;
  readonly viewport: number;
  readonly width: number;
} {
  const height = Math.max(size.rows - STATUS_ROWS, 2);

  return {
    box: { x: 0, y: 0, width: size.columns, height },
    viewport: height - BOX_CHROME_ROWS,
    width: innerWidth(size.columns),
  };
}

/** The layout of every full-screen overlay: the ? help, the graph and the decisions. */
export type OverlayLayout = ReturnType<typeof helpLayout>;

/** Rows under an overlay's one heading row; one fewer when the position line shows. */
export function overlayTextRows(layout: Pick<OverlayLayout, 'viewport'>, lineCount: number): number {
  const rows = Math.max(layout.viewport - OVERLAY_HEADING_ROWS, 0);

  return lineCount > rows ? Math.max(rows - 1, 0) : rows;
}
