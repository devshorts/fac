import { clamp } from './clamp.js';
import { NO_TASK_FILES, type ViewTab } from './task-view/task-view-state.js';

export const OVERVIEW_SIDE_BY_SIDE_MIN_COLUMNS = 100;
/** From this width the Files tab shows its diff beside the list. */
export const FILES_SIDE_BY_SIDE_MIN_COLUMNS = 100;
export const DASHBOARD_SPLIT_MIN_COLUMNS = 120;
/** At and above this width the dashboard detail gets 60% instead of 55%. */
export const DASHBOARD_WIDE_MIN_COLUMNS = 200;

/** Rows outside the panel: title, stage strip, note, tab strip, tab rule, status row, footer. */
export const VIEW_CHROME_ROWS = 7;
/** Rows below every screen body: status row and footer, one row each. */
export const STATUS_ROWS = 2;
/** Frame row where the task view panel starts: header rows 0-2, tab strip row 3, rule row 4. */
export const PANEL_TOP = 5;
/** Frame row of the task view tab strip. */
export const TAB_STRIP_ROW = 3;
/** Detail fields today: waiting, title, stage, size, status, gate, note, branch, worktree, session, resume, files. */
export const DETAIL_ROWS = 12;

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
/** The Chat input box: borders and one text row. */
export const CHAT_INPUT_ROWS = 3;
/** The Files message input: borders, its title and one text row. */
export const FILE_CHAT_INPUT_ROWS = 4;
/** The task view panel keeps at least this many rows, even when the terminal is shorter. */
export const MIN_PANEL_ROWS = 5;
const MIN_DIFF_ROWS = 4;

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
  readonly arrangement: 'split' | 'stacked';
  readonly list: Box;
  readonly detail: Box;
  /** Task rows shown: list.height - 3 (borders, "Tasks" heading). */
  readonly listRows: number;
  /** Text widths inside the boxes: width - 4 (border + paddingX 1). */
  readonly listWidth: number;
  readonly detailWidth: number;
  /** detail.height - 2. */
  readonly detailRows: number;
}

export interface OverviewLayout {
  readonly arrangement: 'side-by-side' | 'stacked';
  readonly briefOuter: number;
  readonly artifactsOuter: number;
  /** Text widths inside a card: outer - 4. */
  readonly briefWidth: number;
  readonly artifactsWidth: number;
  /** columns - 4 (Decisions, Live chat). */
  readonly fullWidth: number;
  /** Body rows (heading and borders excluded); every card's outer height is body + 3. */
  readonly decisionsBody: number;
  readonly briefBody: number;
  readonly artifactsBody: number;
  /** panelRows minus the notice row, every other card's outer height and 3; at least 0. */
  readonly liveChatBody: number;
  /** 1 while the boards notice shows above the cards, else 0. */
  readonly noticeRows: number;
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

export interface TaskViewLayout {
  readonly columns: number;
  /** max(rows - VIEW_CHROME_ROWS, 5); every panel box gets exactly this height. */
  readonly panelRows: number;
  /** columns - 4: Brief, Log, Chat. */
  readonly textWidth: number;
  /** panelRows - 3 (borders, position line). */
  readonly textViewport: number;
  /** panelRows - 5 (borders, 3-row input box). */
  readonly chatViewport: number;
  readonly overview: OverviewLayout;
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

export interface OverviewCardBoxes {
  readonly brief: Box;
  readonly artifacts: Box;
  readonly decisions: Box;
  readonly liveChat: Box;
}

/** Text columns inside a bordered, padded box of `outer` columns. */
export function innerWidth(outer: number): number {
  return Math.max(outer - BOX_CHROME_COLUMNS, 0);
}

/** Minimum widths and the default divider position of a left/right split; widths are outer columns. */
export interface VerticalSplitSpec {
  readonly minLeft: number;
  readonly minRight: number;
  /** Left outer columns when no ratio is set. */
  readonly defaultLeft: (columns: number) => number;
}

/** left + right === columns. */
export interface SplitWidths {
  readonly left: number;
  readonly right: number;
}

/** Left share of the columns, 0 < ratio < 1; undefined means the spec's default. */
export type SplitRatio = number | undefined;

/** Columns one split-narrow or split-widen moves a divider. */
export const SPLIT_STEP_COLUMNS = 4;

function clampLeft(columns: number, left: number, spec: VerticalSplitSpec): number {
  return clamp(left, spec.minLeft, Math.max(columns - spec.minRight, spec.minLeft));
}

/** Clamped widths for a ratio: the left side wins when the columns cannot hold both minimums. */
export function splitWidths(columns: number, ratio: SplitRatio, spec: VerticalSplitSpec): SplitWidths {
  const requested = ratio === undefined ? spec.defaultLeft(columns) : Math.round(columns * ratio);
  const left = clampLeft(columns, requested, spec);

  return { left, right: columns - left };
}

/** The ratio that puts the divider at `left`, clamped as splitWidths clamps. */
export function ratioForLeft(columns: number, left: number, spec: VerticalSplitSpec): number {
  return clampLeft(columns, left, spec) / columns;
}

/** The ratio after moving the divider `deltaColumns` from where `ratio` puts it. */
export function nudgeSplit(
  request: { columns: number; ratio: SplitRatio; deltaColumns: number },
  spec: VerticalSplitSpec
): number {
  const { columns, ratio, deltaColumns } = request;

  return ratioForLeft(columns, splitWidths(columns, ratio, spec).left + deltaColumns, spec);
}

/** List left, detail right; the detail gets 55% of the columns, 60% from DASHBOARD_WIDE_MIN_COLUMNS. */
export const DASHBOARD_SPLIT: VerticalSplitSpec = {
  minLeft: 30,
  minRight: 40,
  defaultLeft: columns => columns - Math.round(columns * (columns >= DASHBOARD_WIDE_MIN_COLUMNS ? 0.6 : 0.55)),
};

function splitDashboard({ columns, rows }: TerminalSize, ratio: SplitRatio): { list: Box; detail: Box } {
  const { left, right } = splitWidths(columns, ratio, DASHBOARD_SPLIT);

  return {
    list: { x: 0, y: 0, width: left, height: rows },
    detail: { x: left, y: 0, width: right, height: rows },
  };
}

function stackDashboard({ columns, rows }: TerminalSize): { list: Box; detail: Box } {
  const detailHeight = clamp(DETAIL_ROWS + 2, 5, Math.floor(rows / 2));
  const listHeight = rows - detailHeight;

  return {
    list: { x: 0, y: 0, width: columns, height: listHeight },
    detail: { x: 0, y: listHeight, width: columns, height: detailHeight },
  };
}

/** `ratio` places the divider when split; stacked layouts ignore it. */
export function dashboardLayout(size: TerminalSize, ratio?: SplitRatio): DashboardLayout {
  const body = { columns: size.columns, rows: Math.max(size.rows - STATUS_ROWS, 0) };
  const split = size.columns >= DASHBOARD_SPLIT_MIN_COLUMNS;
  const { list, detail } = split ? splitDashboard(body, ratio) : stackDashboard(body);

  return {
    arrangement: split ? 'split' : 'stacked',
    list,
    detail,
    listRows: Math.max(list.height - CARD_CHROME_ROWS, 0),
    listWidth: innerWidth(list.width),
    detailWidth: innerWidth(detail.width),
    detailRows: Math.max(detail.height - BOX_CHROME_ROWS, 0),
  };
}

/** The two border columns where the list's right edge meets the detail's left edge; undefined when stacked. */
export function dashboardDivider(layout: DashboardLayout): Box | undefined {
  if (layout.arrangement !== 'split') {
    return undefined;
  }

  return { x: layout.list.x + layout.list.width - 1, y: layout.list.y, width: 2, height: layout.list.height };
}

interface OverviewInput {
  readonly columns: number;
  /** Rows under the notice row, if any. */
  readonly cardRows: number;
  readonly decisionCount: number;
  readonly artifactRows: number;
}

function overviewBodies(input: OverviewInput, sideBySide: boolean) {
  const decisionsBody = clamp(input.decisionCount, 1, 4);
  const decisionsOuter = decisionsBody + CARD_CHROME_ROWS;
  const reserved = CARD_CHROME_ROWS * 3;
  if (sideBySide) {
    const briefBody = clamp(input.cardRows - decisionsOuter - reserved, 2, 7);
    const liveChatBody = input.cardRows - (briefBody + CARD_CHROME_ROWS) - decisionsOuter - CARD_CHROME_ROWS;

    return { decisionsBody, briefBody, artifactsBody: briefBody, liveChatBody: Math.max(liveChatBody, 0) };
  }
  const artifactsBody = clamp(input.artifactRows, 1, 4);
  const artifactsOuter = artifactsBody + CARD_CHROME_ROWS;
  const briefBody = clamp(input.cardRows - decisionsOuter - artifactsOuter - reserved, 1, 5);

  const liveChatBody =
    input.cardRows - (briefBody + CARD_CHROME_ROWS) - artifactsOuter - decisionsOuter - CARD_CHROME_ROWS;

  return { decisionsBody, briefBody, artifactsBody, liveChatBody: Math.max(liveChatBody, 0) };
}

function overviewOuterWidths(columns: number): { briefOuter: number; artifactsOuter: number } {
  if (columns < OVERVIEW_SIDE_BY_SIDE_MIN_COLUMNS) {
    return { briefOuter: columns, artifactsOuter: columns };
  }
  const briefOuter = Math.round((columns * 3) / 5);

  return { briefOuter, artifactsOuter: columns - briefOuter };
}

/** Text width of the Artifacts card; the width its lines are wrapped at before the layout is built. */
export function overviewArtifactsWidth(columns: number): number {
  return innerWidth(overviewOuterWidths(columns).artifactsOuter);
}

function overviewLayout(input: OverviewInput & { readonly noticeRows: number }): OverviewLayout {
  const sideBySide = input.columns >= OVERVIEW_SIDE_BY_SIDE_MIN_COLUMNS;
  const { briefOuter, artifactsOuter } = overviewOuterWidths(input.columns);

  return {
    arrangement: sideBySide ? 'side-by-side' : 'stacked',
    briefOuter,
    artifactsOuter,
    briefWidth: innerWidth(briefOuter),
    artifactsWidth: innerWidth(artifactsOuter),
    fullWidth: innerWidth(input.columns),
    noticeRows: input.noticeRows,
    ...overviewBodies(input, sideBySide),
  };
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

function filesLayout(input: { columns: number; panelRows: number; tab: FilesTabRows }): FilesLayout {
  const { columns, panelRows, tab } = input;
  const sideBySide = columns >= FILES_SIDE_BY_SIDE_MIN_COLUMNS;
  const outer = filesOuterWidths(columns);
  const listHeight = sideBySide ? panelRows : clamp(Math.floor(panelRows / 3), 5, 9);
  const list = { x: 0, y: PANEL_TOP, width: outer.list, height: listHeight };
  const diffTop = sideBySide ? PANEL_TOP : PANEL_TOP + listHeight;
  const diffRoom = sideBySide ? panelRows : panelRows - listHeight;
  const diffHeight = (inputOpen: boolean) => Math.max(diffRoom - (inputOpen ? FILE_CHAT_INPUT_ROWS : 0), MIN_DIFF_ROWS);
  const viewport = (height: number, statusRows: number) => Math.max(height - CARD_CHROME_ROWS - statusRows, 0);
  const diff = { x: sideBySide ? outer.list : 0, y: diffTop, width: outer.diff, height: diffHeight(tab.inputOpen) };

  return {
    arrangement: sideBySide ? 'side-by-side' : 'stacked',
    list,
    diff,
    input: tab.inputOpen ? { ...diff, y: diff.y + diff.height, height: FILE_CHAT_INPUT_ROWS } : undefined,
    listWidth: innerWidth(outer.list),
    listRows: Math.max(listHeight - CARD_CHROME_ROWS, 0),
    diffWidth: innerWidth(outer.diff),
    diffViewport: viewport(diff.height, tab.statusRows),
    diffViewportUnderInput: viewport(diffHeight(true), 1),
  };
}

const CLOSED_FILES_TAB: FilesTabRows = { inputOpen: false, statusRows: 1 };

export function taskViewLayout(input: {
  rows: number;
  columns: number;
  fileNames: readonly string[];
  decisionCount: number;
  /** artifactLines(...).lines.length at overviewArtifactsWidth(columns); used only when stacked. */
  artifactRows: number;
  /** The boards notice row shows above the Overview cards. */
  notice: boolean;
  /** Absent: the input is closed and the status takes one row. */
  filesTab?: FilesTabRows | undefined;
}): TaskViewLayout {
  const { columns } = input;
  const panelRows = Math.max(input.rows - VIEW_CHROME_ROWS, MIN_PANEL_ROWS);
  const noticeRows = input.notice ? 1 : 0;

  return {
    columns,
    panelRows,
    textWidth: innerWidth(columns),
    textViewport: panelRows - BOX_CHROME_ROWS - 1,
    chatViewport: panelRows - BOX_CHROME_ROWS - CHAT_INPUT_ROWS,
    overview: overviewLayout({
      columns,
      cardRows: panelRows - noticeRows,
      noticeRows,
      decisionCount: input.decisionCount,
      artifactRows: input.artifactRows,
    }),
    context: contextLayout({ columns, panelRows, fileNames: input.fileNames }),
    files: filesLayout({ columns, panelRows, tab: input.filesTab ?? CLOSED_FILES_TAB }),
  };
}

/** Frame boxes of the four Overview cards, below the notice row; outer height of each is its body + 3. */
export function overviewCardBoxes(layout: TaskViewLayout): OverviewCardBoxes {
  const { overview, columns } = layout;
  const top = PANEL_TOP + overview.noticeRows;
  const briefHeight = overview.briefBody + CARD_CHROME_ROWS;
  const artifactsHeight = overview.artifactsBody + CARD_CHROME_ROWS;
  const sideBySide = overview.arrangement === 'side-by-side';
  const brief = { x: 0, y: top, width: overview.briefOuter, height: briefHeight };

  const artifacts = sideBySide
    ? { x: overview.briefOuter, y: top, width: overview.artifactsOuter, height: artifactsHeight }
    : { x: 0, y: top + briefHeight, width: columns, height: artifactsHeight };

  const decisionsTop = sideBySide ? top + briefHeight : artifacts.y + artifactsHeight;
  const decisions = { x: 0, y: decisionsTop, width: columns, height: overview.decisionsBody + CARD_CHROME_ROWS };

  const liveChat = {
    x: 0,
    y: decisionsTop + decisions.height,
    width: columns,
    height: overview.liveChatBody + CARD_CHROME_ROWS,
  };

  return { brief, artifacts, decisions, liveChat };
}

export function taskViewPaneBoxes(layout: TaskViewLayout): TaskViewPaneBoxes {
  const { columns, panelRows, context } = layout;
  const panel = { x: 0, y: PANEL_TOP, width: columns, height: panelRows };

  const chatInput = {
    x: BOX_BODY_LEFT,
    y: PANEL_TOP + 1 + layout.chatViewport,
    width: innerWidth(columns),
    height: CHAT_INPUT_ROWS,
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
