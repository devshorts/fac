import type { TaskView } from '../engine/engine-contracts.js';
import type { DashboardLayout } from './dashboard/dashboard-layout.js';
import type { DetailPane, GatePaneBuild } from './dashboard/detail-pane.js';
import type { TaskDetailData } from './dashboard/task-detail-data.js';
import type { TaskListContent } from './dashboard/task-list-content.js';
import type { LayoutNode } from './layout/layout-schema.js';
import type { LineEditorState } from './line-editor.js';
import type { TaskViewData } from './task-view/task-view-data.js';
import type { FocusContext, TextWindow } from './task-view/task-view-focus.js';
import type { CardIds, CardsPane, TabPane, TaskViewTab, TaskViewTabs } from './task-view/task-view-tabs.js';
import type { StyledLine } from './text/styled-text.js';

import { foldMarkerColumn, taskGraphColumns } from './dashboard/task-graph-lines.js';
import { type TaskListEntry, taskListWindow } from './dashboard/task-list-window.js';
import {
  dashboardRegions,
  type HitRegion,
  overviewPane,
  type PaneContent,
  type PaneId,
  type PaneRegionsInput,
  taskViewRegions,
} from './hit-regions.js';
import { leafBoxes } from './layout/screen-boxes.js';
import { lineInputRowCount } from './line-input-spans.js';
import {
  type Box,
  chatInputWidth,
  filesDiffWidth,
  taskPanelBox,
  taskViewLayout,
  type TaskViewLayout,
  type TerminalSize,
  viewportFor,
} from './screen-layout.js';
import {
  diffPane,
  filesFrame,
  type FilesFrame,
  type FilesSelection,
  filesSelection,
  type FilesTabData,
} from './task-view/files/files-panes.js';
import { type DiffWindow, hunkOnScreen, scrollToHunk } from './task-view/files/hunk-selection.js';
import { perCard } from './task-view/overview-card-specs.js';
import { overviewFrame, type OverviewFrame, type OverviewInputs } from './task-view/overview-frame.js';
import { headerRows } from './task-view/task-view-header.js';
import { textTabLines } from './task-view/task-view-model.js';
import { paneState, withPaneState } from './task-view/task-view-panes.js';
import { clampScroll, focusedCard, resolveView, type SingleView, type ViewState } from './task-view/task-view-state.js';
import { shownTab } from './task-view/task-view-tabs.js';

export interface CardsPaneFrame {
  readonly kind: 'cards';
  readonly cards: CardIds;
  readonly panel: Box;
  readonly overview: OverviewFrame;
}

export interface ViewPaneFrame {
  readonly kind: 'view';
  readonly view: SingleView;
  /** The frame's `shown` as this view sees it; see paneState. */
  readonly state: ViewState;
  /** layout.panel is the box of the pane. */
  readonly layout: TaskViewLayout;
  /** textTabLines of the view; on Files, the diff. */
  readonly lines: readonly StyledLine[];
  /** Clamped first visible line of `lines`. */
  readonly scroll: number;
}

export interface GatePaneFrame {
  readonly kind: 'gate';
  /** layout.panel is the box of the pane. */
  readonly layout: TaskViewLayout;
  readonly gate: DetailPane;
}

export type PaneFrame = CardsPaneFrame | GatePaneFrame | ViewPaneFrame;

/** Everything one frame of the task view is drawn from; the hit regions read the same values. */
export interface ViewFrame {
  readonly data: TaskViewData;
  /** The cells of all panes together. */
  readonly panel: Box;
  /**
   * The view state resolved against the task files and, while Files is on screen, the changed files. While the Files
   * input has focus its `scroll` is the one drawn, so a wheel or esc moves on from the rows on screen.
   */
  readonly shown: ViewState;
  /** The panes of the shown tab, in tree order. */
  readonly panes: readonly PaneFrame[];
  readonly tabs: TaskViewTabs;
  /** Set while Files is on screen. */
  readonly files: FilesFrame | undefined;
  /** Set on the gate tab only. */
  readonly gate: DetailPane | undefined;
  readonly regions: readonly HitRegion[];
  readonly focus: FocusContext;
}

export interface DashboardFrame {
  readonly layout: DashboardLayout;
  readonly regions: readonly HitRegion[];
}

export interface ViewFrameRequest extends OverviewInputs {
  readonly data: TaskViewData;
  readonly detail: TaskDetailData;
  readonly tabs: TaskViewTabs;
  /** On a view the tabs hold; see placeView. */
  readonly viewState: ViewState;
  readonly size: TerminalSize;
  /** Read while Files is on screen; undefined otherwise. */
  readonly files: FilesTabData | undefined;
  /** Drafts of the shown task; their wrapped rows set the input heights. */
  readonly drafts: { readonly chat: LineEditorState; readonly files: LineEditorState };
  /** Called while the gate tab shows, with the text size of its panel. */
  readonly gatePane: (layout: GatePaneBuild['layout']) => DetailPane;
}

/** The lines above the pane's sign row, so that no link under it can be clicked. */
function gatePaneContent({ lines, window }: DetailPane): PaneContent {
  return { lines: lines.slice(0, window.scroll + window.viewport), scroll: window.scroll };
}

export function viewPane(frame: Pick<ViewFrame, 'panes'>, view: SingleView): ViewPaneFrame | undefined {
  return frame.panes.find((pane): pane is ViewPaneFrame => pane.kind === 'view' && pane.view === view);
}

/** What a pane draws, keyed by the pane the hit regions name. */
export function viewPanes(pane: PaneFrame): Partial<Record<PaneId, PaneContent>> {
  if (pane.kind === 'cards') {
    return Object.fromEntries(pane.cards.map(card => [overviewPane(card), pane.overview.windows.cards[card]]));
  }
  if (pane.kind === 'gate') {
    return { 'gate-panel': gatePaneContent(pane.gate) };
  }
  const text = { lines: pane.lines, scroll: pane.scroll };
  switch (pane.view) {
    case 'chat':
      return { 'chat-history': text };
    case 'context':
      return { 'context-reader': text };
    case 'files':
      return { 'files-diff': text };
    case 'brief':
      return { 'brief-text': text };
    case 'log':
      return { 'log-text': text };
    case 'timing':
      return { 'timing-text': text };
  }
}

const NO_TEXT: TextWindow = { lineCount: 0, viewport: 0 };
const NO_CARD = { ...NO_TEXT, scroll: 0 };

/** A Files input that grows takes diff rows; the hunk its message names keeps at least one on screen. */
function scrollUnderInput({ hunk, scroll }: Pick<ViewState, 'hunk' | 'scroll'>, window: DiffWindow): number {
  return hunkOnScreen(hunk, scroll, window) === hunk ? scroll : scrollToHunk(hunk, scroll, window);
}

interface PlacedPane {
  readonly pane: TabPane;
  readonly box: Box;
}

function placedPanes({ node, panes }: TaskViewTab, box: Box): PlacedPane[] {
  if (node === undefined) {
    return panes.map(pane => ({ pane, box }));
  }
  const paneAt = (leaf: LayoutNode) => panes.find(pane => pane.kind !== 'gate' && pane.node === leaf);

  return leafBoxes({ node, box }, leaf => paneAt(leaf) !== undefined).flatMap(leaf => {
    const pane = paneAt(leaf.node);

    return pane === undefined ? [] : [{ pane, box: leaf.box }];
  });
}

/** The request with the view state resolved. */
interface PaneRequest extends Omit<ViewFrameRequest, 'viewState'> {
  readonly resolved: ViewState;
  readonly selection: FilesSelection | undefined;
}

function resolvedRequest({ viewState, ...request }: ViewFrameRequest, placed: readonly PlacedPane[]): PaneRequest {
  const { files, detail } = request;
  const resolved = resolveView(viewState, detail.files.length);
  const filesBox = placed.find(({ pane }) => pane.kind === 'view' && pane.view === 'files')?.box;
  if (files === undefined || filesBox === undefined) {
    return { ...request, resolved, selection: undefined };
  }
  const selection = filesSelection(files, paneState(resolved, 'files'), filesBox.width);

  return { ...request, resolved: withPaneState(resolved, 'files', selection.shown), selection };
}

interface BuiltPane {
  readonly frame: PaneFrame;
  /** Set for Files. */
  readonly files?: FilesFrame;
}

function viewPaneFrame(view: SingleView, panel: Box, request: PaneRequest): BuiltPane {
  const { data, detail, files, drafts, resolved, selection } = request;
  const state = paneState(resolved, view);

  const layout = taskViewLayout({
    panel,
    fileNames: detail.files,
    filesTab: selection?.rows,
    inputRows: {
      chat: lineInputRowCount(drafts.chat, chatInputWidth(panel.width)),
      files: lineInputRowCount(drafts.files, filesDiffWidth(panel.width)),
    },
  });

  if (view === 'files' && files !== undefined && selection !== undefined) {
    return filesPaneFrame(files, { tree: selection.tree, state, layout });
  }

  const content = {
    chat: data.model.chat,
    files: data.files,
    logTitle: detail.logTitle,
    logLines: detail.logLines,
    toolTimings: data.toolTimings,
  };

  const lines = textTabLines(state, content, layout);
  const scroll = clampScroll(state.scroll, lines.length, viewportFor(view, layout));

  return { frame: { kind: 'view', view, state, layout, lines, scroll } };
}

function filesPaneFrame(
  files: FilesTabData,
  { tree, state, layout }: Pick<FilesSelection, 'tree'> & { readonly state: ViewState; readonly layout: TaskViewLayout }
): BuiltPane {
  const diff = diffPane(files, state, layout.files.diffWidth);
  const { lines, hunkRows } = diff;
  const window = { hunkRows, lineCount: lines.length, viewport: viewportFor('files', layout) };
  const clamped = clampScroll(state.scroll, window.lineCount, window.viewport);
  const inputFocused = state.focus === 'input';
  const scroll = inputFocused ? scrollUnderInput({ hunk: state.hunk, scroll: clamped }, window) : clamped;
  const shown = inputFocused ? { ...state, scroll } : state;

  return {
    frame: { kind: 'view', view: 'files', state: shown, layout, lines, scroll },
    files: filesFrame(files, { tree, diff, state: shown, scroll, layout: layout.files }),
  };
}

function cardsPaneFrame(pane: CardsPane, panel: Box, request: PaneRequest & { notice: string | undefined }): BuiltPane {
  const { data, resolved: state, now, timelineView, changes, notice } = request;
  const overview = overviewFrame({ model: data.model, pane, panel, notice, state, now, timelineView, changes });

  return { frame: { kind: 'cards', cards: pane.cards, panel, overview } };
}

function gatePaneFrame(panel: Box, { detail, gatePane }: PaneRequest): BuiltPane {
  const layout = taskViewLayout({ panel, fileNames: detail.files });
  const gate = gatePane({ detailWidth: layout.textWidth, detailRows: viewportFor('gate', layout) });

  return { frame: { kind: 'gate', layout, gate } };
}

/** The panes in order; the first with cards says that boards are not published. */
function builtPanes(placed: readonly PlacedPane[], request: PaneRequest): BuiltPane[] {
  const firstCards = placed.find(({ pane }) => pane.kind === 'cards')?.pane;

  return placed.map(({ pane, box }) => {
    if (pane.kind === 'view') {
      return viewPaneFrame(pane.view, box, request);
    }
    if (pane.kind === 'gate') {
      return gatePaneFrame(box, request);
    }
    const notice = pane === firstCards ? request.data.model.boardsNotice : undefined;

    return cardsPaneFrame(pane, box, { ...request, notice });
  });
}

function textWindow({ view, layout, lines }: ViewPaneFrame): TextWindow {
  return { lineCount: lines.length, viewport: viewportFor(view, layout) };
}

/** Lines and rows of every pane on screen, for the keys and the wheel. */
function paneWindows(
  panes: readonly PaneFrame[],
  shown: ViewState
): Pick<FocusContext, 'cards' | 'lineCount' | 'others' | 'viewport'> {
  const views = panes.filter(pane => pane.kind === 'view');
  const withKeys = views.find(({ view }) => view === shown.tab);
  const others = views.filter(pane => pane !== withKeys).map(pane => [pane.view, textWindow(pane)]);

  const cards = perCard(({ id }) => {
    const holder = panes.find(pane => pane.kind === 'cards' && pane.cards.includes(id));

    return holder?.kind === 'cards' ? holder.overview.windows.cardSizes[id] : NO_CARD;
  });

  return {
    ...(withKeys === undefined ? NO_TEXT : textWindow(withKeys)),
    others: Object.fromEntries(others) as FocusContext['others'],
    cards,
  };
}

function regionsInput(pane: PaneFrame): PaneRegionsInput {
  const contents = viewPanes(pane);

  switch (pane.kind) {
    case 'cards':
      return { kind: 'cards', panel: pane.panel, overview: pane.overview.layout, contents };
    case 'gate':
      return { kind: 'gate', layout: pane.layout, contents };
    case 'view':
      return { kind: 'view', view: pane.view, layout: pane.layout, state: pane.state, contents };
  }
}

export function buildViewFrame(request: ViewFrameRequest): ViewFrame {
  const { data, detail, tabs, viewState, size } = request;
  const headerHeight = headerRows(data.model.header);
  const panel = taskPanelBox(size, headerHeight);
  const tab = shownTab(tabs, viewState);
  const placed = tab === undefined ? [] : placedPanes(tab, panel);
  const paneRequest = resolvedRequest(request, placed);
  const { resolved, selection } = paneRequest;
  const built = builtPanes(placed, paneRequest);
  const panes = built.map(pane => pane.frame);
  const files = built.find(pane => pane.files !== undefined)?.files;

  const withKeys = panes.find((pane): pane is ViewPaneFrame => pane.kind === 'view' && pane.view === resolved.tab);
  const shown = withKeys?.state ?? resolved;
  const { links } = data.model.artifacts;
  const hunkRows = files?.diff.hunkRows ?? [];
  const fileCount = detail.files.length;

  return {
    data,
    panel,
    shown,
    panes,
    tabs,
    files,
    gate: panes.find(pane => pane.kind === 'gate')?.gate,
    regions: taskViewRegions({
      tabs,
      fileCount,
      headerRows: headerHeight,
      panes: panes.map(regionsInput),
      artifactUrls: links.map(link => link.url),
      changes: { listItems: files?.listItems ?? [], hunkRows },
    }),
    focus: {
      tabs,
      fileCount,
      changeRows: selection?.tree ?? [],
      changeCount: selection?.changeCount ?? 0,
      hunkRows,
      linkCount: links.length,
      ...paneWindows(panes, shown),
    },
  };
}

export function buildDashboardFrame(request: {
  layout: DashboardLayout;
  content: TaskListContent;
  selected: TaskView | undefined;
}): DashboardFrame {
  const { layout, content, selected } = request;

  const index = Math.max(
    content.rows.findIndex(row => row.view === selected),
    0
  );

  const lineEntries = taskListWindow<TaskListEntry>(content.entries, index, layout.listRows);

  const foldColumn =
    content.mode === 'graph' ? foldMarkerColumn(taskGraphColumns(content, layout.listWidth)) : undefined;

  return { layout, regions: dashboardRegions({ layout, lineEntries, foldColumn }) };
}

/** The url of the selected link while the Links card has focus. */
export function selectedLinkOf(frame: ViewFrame | undefined): string | undefined {
  if (frame === undefined || focusedCard(frame.shown) !== 'links') {
    return undefined;
  }
  const { links } = frame.data.model.artifacts;

  return links[Math.min(frame.shown.link, links.length - 1)]?.url;
}

/** The row of the Links card that the link is on; the last link's when there are fewer. */
export function selectedLinkRow({ selectableRows }: OverviewFrame, link: number): number | undefined {
  return selectableRows[Math.min(link, selectableRows.length - 1)];
}
