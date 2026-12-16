import type { TaskView } from '../engine/engine-contracts.js';
import type { DashboardRow } from '../views/task-order.js';
import type { TaskDetailData } from './dashboard/task-detail-data.js';
import type { TaskViewData } from './task-view/task-view-data.js';
import type { FocusContext } from './task-view/task-view-focus.js';
import type { StyledLine } from './text/styled-text.js';

import { taskListWindow } from './dashboard/task-list-window.js';
import {
  dashboardRegions,
  type HitRegion,
  overviewPane,
  type PaneContent,
  type PaneId,
  taskViewRegions,
} from './hit-regions.js';
import {
  dashboardLayout,
  type DashboardLayout,
  overviewArtifactsWidth,
  type SplitRatio,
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
import { OVERVIEW_CARD_SPECS } from './task-view/overview-card-specs.js';
import { overviewCards } from './task-view/overview-cards.js';
import { overviewWindows, type OverviewWindows } from './task-view/overview-windows.js';
import { artifactLines, textTabLines } from './task-view/task-view-model.js';
import { clampScroll, focusedCard, resolveView, type ViewState } from './task-view/task-view-state.js';

/** Everything one frame of the task view is drawn from; the hit regions read the same values. */
export interface ViewFrame {
  readonly data: TaskViewData;
  readonly layout: TaskViewLayout;
  /** The view state resolved against the task files and, on the Files tab, the changed files. */
  readonly shown: ViewState;
  /** textTabLines of the shown tab; on the Files tab, the diff. */
  readonly lines: readonly StyledLine[];
  /** Clamped first visible line of `lines`. */
  readonly scroll: number;
  readonly windows: OverviewWindows;
  /** Set on the Files tab only. */
  readonly files: FilesFrame | undefined;
  /** Links card row of each link. */
  readonly selectableRows: readonly number[];
  readonly regions: readonly HitRegion[];
  readonly focus: FocusContext;
}

export interface DashboardFrame {
  readonly layout: DashboardLayout;
  readonly regions: readonly HitRegion[];
}

export interface ViewFrameRequest {
  readonly data: TaskViewData;
  readonly detail: TaskDetailData;
  readonly viewState: ViewState;
  readonly size: TerminalSize;
  /** Read while the Files tab shows; undefined on every other tab. */
  readonly files: FilesTabData | undefined;
}

/** What each pane of the shown tab draws, keyed by the pane the hit regions name. */
export function viewPanes(
  frame: Pick<ViewFrame, 'lines' | 'scroll' | 'shown' | 'windows'>
): Partial<Record<PaneId, PaneContent>> {
  const text = { lines: frame.lines, scroll: frame.scroll };
  switch (frame.shown.tab) {
    case 'overview':
      return Object.fromEntries(OVERVIEW_CARD_SPECS.map(({ id }) => [overviewPane(id), frame.windows.cards[id]]));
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

export function buildViewFrame({ data, detail, viewState, size, files }: ViewFrameRequest): ViewFrame {
  const { model } = data;
  const fileCount = detail.files.length;
  const selection = files === undefined ? undefined : filesSelection(files, viewState, size.columns);
  const shown = selection?.shown ?? resolveView(viewState, fileCount);
  const artifacts = artifactLines(model.artifacts, overviewArtifactsWidth(size.columns));

  const layout = taskViewLayout({
    ...size,
    fileNames: detail.files,
    decisionCount: model.decisions.length,
    artifactRows: artifacts.lines.length,
    notice: model.boardsNotice !== undefined,
    filesTab: selection?.rows,
  });

  const diff = files === undefined ? undefined : diffPane(files, shown, layout.files.diffWidth);
  const content = { chat: model.chat, files: data.files, logTitle: detail.logTitle, logLines: detail.logLines };
  const lines = diff?.lines ?? textTabLines(shown, content, layout);
  const viewport = viewportFor(shown.tab, layout);
  const scroll = clampScroll(shown.scroll, lines.length, viewport);

  const windows = overviewWindows(overviewCards(model, layout.overview, artifacts), {
    rows: {
      brief: layout.overview.briefBody,
      links: layout.overview.artifactsBody,
      decisions: layout.overview.decisionsBody,
      liveChat: layout.overview.liveChatBody,
    },
    state: shown,
  });

  const changePaths = selection?.changePaths ?? [];
  const hunkRows = diff?.hunkRows ?? [];

  const focus = {
    fileCount,
    changePaths,
    hunkRows,
    linkCount: model.artifacts.links.length,
    lineCount: lines.length,
    viewport,
    cards: windows.cardSizes,
  };

  const artifactUrls = model.artifacts.links.map(link => link.url);
  const panes = viewPanes({ shown, lines, scroll, windows });

  const filesTab =
    files === undefined || diff === undefined
      ? undefined
      : filesFrame(files, { diff, state: shown, scroll, layout: layout.files });

  const changes = { listFiles: filesTab?.listFiles ?? [], hunkRows };

  return {
    data,
    layout,
    shown,
    lines,
    scroll,
    windows,
    files: filesTab,
    selectableRows: artifacts.selectableRows,
    regions: taskViewRegions({ layout, state: shown, fileCount, panes, artifactUrls, changes }),
    focus,
  };
}

export function buildDashboardFrame(request: {
  size: TerminalSize;
  rows: readonly DashboardRow[];
  selected: TaskView | undefined;
  /** The list's share of a split dashboard; undefined for the default. */
  ratio: SplitRatio;
}): DashboardFrame {
  const { size, rows, selected, ratio } = request;
  const layout = dashboardLayout(size, ratio);

  const index = Math.max(
    rows.findIndex(row => row.view === selected),
    0
  );

  const lineTasks = taskListWindow(rows, index, layout.listRows).map(entry =>
    entry.kind === 'task' ? entry.index : undefined
  );

  return { layout, regions: dashboardRegions({ layout, lineTasks }) };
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
  return frame.selectableRows[Math.min(frame.shown.link, frame.selectableRows.length - 1)];
}
