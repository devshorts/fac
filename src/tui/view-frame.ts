import type { TaskView } from '../engine/engine-contracts.js';
import type { DashboardLayout } from './dashboard/dashboard-layout.js';
import type { TaskDetailData } from './dashboard/task-detail-data.js';
import type { TaskListContent } from './dashboard/task-list-content.js';
import type { LineEditorState } from './line-editor.js';
import type { TaskViewData } from './task-view/task-view-data.js';
import type { FocusContext } from './task-view/task-view-focus.js';
import type { TaskViewTabs } from './task-view/task-view-tabs.js';
import type { StyledLine } from './text/styled-text.js';

import { foldMarkerColumn, taskGraphColumns } from './dashboard/task-graph-lines.js';
import { taskListWindow } from './dashboard/task-list-window.js';
import {
  dashboardRegions,
  type HitRegion,
  overviewPane,
  type PaneContent,
  type PaneId,
  taskViewRegions,
} from './hit-regions.js';
import { lineInputRowCount } from './line-input-spans.js';
import {
  chatInputWidth,
  filesDiffWidth,
  taskViewLayout,
  type TaskViewLayout,
  type TerminalSize,
  viewportFor,
} from './screen-layout.js';
import {
  diffPane,
  filesFrame,
  type FilesFrame,
  filesSelection,
  type FilesTabData,
} from './task-view/files/files-panes.js';
import { type DiffWindow, hunkOnScreen, scrollToHunk } from './task-view/files/hunk-selection.js';
import { OVERVIEW_CARD_SPECS, perCard } from './task-view/overview-card-specs.js';
import { overviewFrame, type OverviewFrame, type OverviewInputs } from './task-view/overview-frame.js';
import { headerRows } from './task-view/task-view-header.js';
import { textTabLines } from './task-view/task-view-model.js';
import { clampScroll, focusedCard, resolveView, type ViewState } from './task-view/task-view-state.js';
import { shownCards } from './task-view/task-view-tabs.js';

/** Everything one frame of the task view is drawn from; the hit regions read the same values. */
export interface ViewFrame {
  readonly data: TaskViewData;
  readonly layout: TaskViewLayout;
  /**
   * The view state resolved against the task files and, on the Files tab, the changed files. While the Files input has
   * focus its `scroll` is the one drawn, so a wheel or esc moves on from the rows on screen.
   */
  readonly shown: ViewState;
  /** textTabLines of the shown tab; on the Files tab, the diff. */
  readonly lines: readonly StyledLine[];
  /** Clamped first visible line of `lines`. */
  readonly scroll: number;
  /** Set while the shown tab holds cards. */
  readonly overview: OverviewFrame | undefined;
  readonly tabs: TaskViewTabs;
  /** Set on the Files tab only. */
  readonly files: FilesFrame | undefined;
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
  /** Read while the Files tab shows; undefined on every other tab. */
  readonly files: FilesTabData | undefined;
  /** Drafts of the shown task; their wrapped rows set the input heights. */
  readonly drafts: { readonly chat: LineEditorState; readonly files: LineEditorState };
}

/** What each pane of the shown tab draws, keyed by the pane the hit regions name. */
export function viewPanes(
  frame: Pick<ViewFrame, 'lines' | 'overview' | 'scroll' | 'shown'>
): Partial<Record<PaneId, PaneContent>> {
  const text = { lines: frame.lines, scroll: frame.scroll };
  switch (frame.shown.tab) {
    case 'overview':
      return Object.fromEntries(
        OVERVIEW_CARD_SPECS.map(({ id }) => [overviewPane(id), frame.overview?.windows.cards[id]])
      );
    case 'chat':
      return { 'chat-history': text };
    case 'context':
      return { 'context-reader': text };
    case 'files':
      return { 'files-diff': text };
    case 'brief':
    case 'log':
      return { text };
  }
}

const NO_CARDS: FocusContext['cards'] = perCard(() => ({ lineCount: 0, viewport: 0, scroll: 0 }));

/** A Files input that grows takes diff rows; the hunk its message names keeps at least one on screen. */
function scrollUnderInput({ hunk, scroll }: Pick<ViewState, 'hunk' | 'scroll'>, window: DiffWindow): number {
  return hunkOnScreen(hunk, scroll, window) === hunk ? scroll : scrollToHunk(hunk, scroll, window);
}

export function buildViewFrame(request: ViewFrameRequest): ViewFrame {
  const { data, detail, tabs, viewState, size, files, drafts } = request;
  const { model } = data;
  const fileCount = detail.files.length;
  const selection = files === undefined ? undefined : filesSelection(files, viewState, size.columns);
  const resolved = selection?.shown ?? resolveView(viewState, fileCount);

  const layout = taskViewLayout({
    ...size,
    headerRows: headerRows(model.header),
    fileNames: detail.files,
    filesTab: selection?.rows,
    inputRows: {
      chat: lineInputRowCount(drafts.chat, chatInputWidth(size.columns)),
      files: lineInputRowCount(drafts.files, filesDiffWidth(size.columns)),
    },
  });

  const diff = files === undefined ? undefined : diffPane(files, resolved, layout.files.diffWidth);
  const content = { chat: model.chat, files: data.files, logTitle: detail.logTitle, logLines: detail.logLines };
  const lines = diff?.lines ?? textTabLines(resolved, content, layout);
  const viewport = viewportFor(resolved.tab, layout);
  const hunkRows = diff?.hunkRows ?? [];
  const clamped = clampScroll(resolved.scroll, lines.length, viewport);
  const filesInputFocused = diff !== undefined && resolved.focus === 'input';

  const scroll = filesInputFocused
    ? scrollUnderInput({ hunk: resolved.hunk, scroll: clamped }, { hunkRows, lineCount: lines.length, viewport })
    : clamped;

  const shown = filesInputFocused ? { ...resolved, scroll } : resolved;

  const { now, timelineView, changes } = request;
  const pane = shownCards(tabs, shown);

  const overview =
    pane === undefined ? undefined : overviewFrame({ model, pane, state: shown, layout, now, timelineView, changes });

  const changePaths = selection?.changePaths ?? [];

  const focus = {
    tabs,
    fileCount,
    changePaths,
    hunkRows,
    linkCount: model.artifacts.links.length,
    lineCount: lines.length,
    viewport,
    cards: overview?.windows.cardSizes ?? NO_CARDS,
  };

  const artifactUrls = model.artifacts.links.map(link => link.url);
  const panes = viewPanes({ shown, lines, scroll, overview });

  const filesTab =
    files === undefined || diff === undefined
      ? undefined
      : filesFrame(files, { diff, state: shown, scroll, layout: layout.files });

  const filesRegions = { listFiles: filesTab?.listFiles ?? [], hunkRows };

  return {
    data,
    layout,
    shown,
    lines,
    scroll,
    overview,
    tabs,
    files: filesTab,
    regions: taskViewRegions({
      layout,
      tabs,
      overview: overview?.layout,
      state: shown,
      fileCount,
      panes,
      artifactUrls,
      changes: filesRegions,
    }),
    focus,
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

  const lineEntries = taskListWindow(content.entries, index, layout.listRows);

  const foldColumn =
    content.graph === undefined ? undefined : foldMarkerColumn(taskGraphColumns(content, layout.listWidth));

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

export function selectedLinkRow(frame: ViewFrame): number | undefined {
  const rows = frame.overview?.selectableRows ?? [];

  return rows[Math.min(frame.shown.link, rows.length - 1)];
}
