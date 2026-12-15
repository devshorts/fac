import type { TaskView } from '../engine/engine-contracts.js';
import type { DashboardRow } from '../views/task-order.js';
import type { TaskDetailData } from './dashboard/task-detail-data.js';
import { taskListWindow } from './dashboard/task-list-window.js';
import { dashboardRegions, taskViewRegions, type HitRegion, type PaneContent, type PaneId } from './hit-regions.js';
import {
  dashboardLayout,
  overviewArtifactsWidth,
  taskViewLayout,
  viewportFor,
  type DashboardLayout,
  type SplitRatio,
  type TaskViewLayout,
  type TerminalSize,
} from './screen-layout.js';
import { overviewWindows, type OverviewWindows } from './task-view/overview-windows.js';
import type { TaskViewData } from './task-view/task-view-data.js';
import type { FocusContext, MouseContext } from './task-view/task-view-focus.js';
import { artifactLines, overviewCards, textTabLines } from './task-view/task-view-model.js';
import { clampScroll, resolveView, type ViewState } from './task-view/task-view-state.js';
import type { StyledLine } from './text/styled-text.js';

/** Everything one frame of the task view is drawn from; the hit regions read the same values. */
export interface ViewFrame {
  readonly data: TaskViewData;
  readonly layout: TaskViewLayout;
  /** The view state resolved against the file count. */
  readonly shown: ViewState;
  /** textTabLines of the shown tab. */
  readonly lines: readonly StyledLine[];
  /** Clamped first visible line of `lines`. */
  readonly scroll: number;
  readonly windows: OverviewWindows;
  /** Artifacts card row of each link. */
  readonly selectableRows: readonly number[];
  readonly regions: readonly HitRegion[];
  readonly focus: FocusContext;
  readonly mouse: MouseContext;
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
}

/** What each pane of the shown tab draws, keyed by the pane the hit regions name. */
export function viewPanes(frame: Pick<ViewFrame, 'shown' | 'lines' | 'scroll' | 'windows'>): Partial<Record<PaneId, PaneContent>> {
  const text = { lines: frame.lines, scroll: frame.scroll };
  switch (frame.shown.tab) {
    case 'overview':
      return {
        'overview-brief': frame.windows.brief,
        'overview-artifacts': frame.windows.artifacts,
        'overview-decisions': frame.windows.decisions,
        'overview-live-chat': frame.windows.liveChat,
      };
    case 'chat':
      return { 'chat-history': text };
    case 'context':
      return { 'context-reader': text };
    default:
      return { text };
  }
}

export function buildViewFrame({ data, detail, viewState, size }: ViewFrameRequest): ViewFrame {
  const { model } = data;
  const fileCount = detail.files.length;
  const artifacts = artifactLines(model.artifacts, overviewArtifactsWidth(size.columns));
  const layout = taskViewLayout({
    ...size,
    fileNames: detail.files,
    decisionCount: model.decisions.length,
    artifactRows: artifacts.lines.length,
    notice: model.boardsNotice !== undefined,
  });
  const shown = resolveView(viewState, fileCount);
  const content = { chat: model.chat, files: data.files, logTitle: detail.logTitle, logLines: detail.logLines };
  const lines = textTabLines(shown, content, layout);
  const viewport = viewportFor(shown.tab, layout);
  const scroll = clampScroll(shown.scroll, lines.length, viewport);
  const windows = overviewWindows(overviewCards(model, layout.overview, artifacts), { layout: layout.overview, state: shown });
  const selectableRows = artifacts.selectableRows;
  const focus = { fileCount, linkCount: model.artifacts.links.length, lineCount: lines.length, viewport };
  const panes = viewPanes({ shown, lines, scroll, windows });
  const regions = taskViewRegions({ layout, state: shown, fileCount, panes, artifactRows: selectableRows });
  return { data, layout, shown, lines, scroll, windows, selectableRows, regions, focus, mouse: { ...focus, cards: windows.mouseCards } };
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
    rows.findIndex((row) => row.view === selected),
    0,
  );
  const lineTasks = taskListWindow(rows, index, layout.listRows).map((entry) => (entry.kind === 'task' ? entry.index : undefined));
  return { layout, regions: dashboardRegions({ layout, lineTasks }) };
}

/** The url of the selected Artifacts link while the Overview panel has focus. */
export function selectedLinkOf(frame: ViewFrame | undefined): string | undefined {
  if (frame === undefined || frame.shown.tab !== 'overview' || frame.shown.focus !== 'panel') return undefined;
  const { links } = frame.data.model.artifacts;
  return links[Math.min(frame.shown.link, links.length - 1)]?.url;
}

export function selectedArtifactRow(frame: ViewFrame): number | undefined {
  return frame.selectableRows[Math.min(frame.shown.link, frame.selectableRows.length - 1)];
}
