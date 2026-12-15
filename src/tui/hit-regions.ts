import {
  listWindowStart,
  overviewCardBoxes,
  PANEL_TOP,
  TAB_STRIP_ROW,
  type Box,
  type DashboardLayout,
  type TaskViewLayout,
} from './screen-layout.js';
import type { StyledLine } from './styled-text.js';
import { tabStripCells, type ViewState, type ViewTab } from './task-view-state.js';

export type PaneId =
  | 'overview-brief'
  | 'overview-artifacts'
  | 'overview-decisions'
  | 'overview-live-chat'
  | 'chat-history'
  | 'chat-input'
  | 'text'
  | 'files-list'
  | 'files-reader'
  | 'dashboard-list'
  | 'dashboard-detail';

export type HitTarget =
  | { readonly kind: 'tab'; readonly tab: ViewTab }
  /** row: content index at the hit row (files-list: file index; dashboard-list: task index). */
  | { readonly kind: 'pane'; readonly pane: PaneId; readonly row: number | undefined }
  /** linkIndex: index into ArtifactsSummary.links when the link is an Artifacts row. */
  | { readonly kind: 'link'; readonly url: string; readonly linkIndex: number | undefined };

export interface HitRegion extends Box {
  readonly target: HitTarget;
}

export interface PaneContent {
  readonly lines: readonly StyledLine[];
  /** First line shown, already clamped or windowed. */
  readonly scroll: number;
}

type PaneContents = Partial<Record<PaneId, PaneContent>>;

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Border row plus heading row above a card or list body. */
const BODY_TOP_OFFSET = 2;
const BODY_LEFT_OFFSET = 2;
const CHAT_INPUT_ROWS = 3;

function contains(box: Box, point: Point): boolean {
  return point.x >= box.x && point.x < box.x + box.width && point.y >= box.y && point.y < box.y + box.height;
}

/** The last region containing the point wins, so link regions are listed after their pane. */
export function hitTest(regions: readonly HitRegion[], point: Point): HitTarget | undefined {
  return regions.findLast((region) => contains(region, point))?.target;
}

function lineLinkRegions(line: StyledLine, origin: Point): HitRegion[] {
  const regions: HitRegion[] = [];
  let column = origin.x;
  for (const piece of line.spans) {
    if (piece.url !== undefined && piece.text.length > 0) {
      const target: HitTarget = { kind: 'link', url: piece.url, linkIndex: undefined };
      regions.push({ x: column, y: origin.y, width: piece.text.length, height: 1, target });
    }
    column += piece.text.length;
  }
  return regions;
}

/** One region per visible span with `url`, from the lines a pane shows starting at `scroll`. */
export function linkRegions(request: {
  lines: readonly StyledLine[];
  scroll: number;
  origin: Point;
  height: number;
}): HitRegion[] {
  const visible = request.lines.slice(request.scroll, request.scroll + Math.max(request.height, 0));
  return visible.flatMap((line, index) => lineLinkRegions(line, { x: request.origin.x, y: request.origin.y + index }));
}

function paneRegion(box: Box, pane: PaneId): HitRegion {
  return { ...box, target: { kind: 'pane', pane, row: undefined } };
}

function bodyOrigin(box: Box): Point {
  return { x: box.x + BODY_LEFT_OFFSET, y: box.y + BODY_TOP_OFFSET };
}

function paneLinks(content: PaneContent | undefined, origin: Point, height: number): HitRegion[] {
  return content === undefined ? [] : linkRegions({ lines: content.lines, scroll: content.scroll, origin, height });
}

function tabRegions(fileCount: number): HitRegion[] {
  return tabStripCells(fileCount).map((cell) => ({
    x: cell.start,
    y: TAB_STRIP_ROW,
    width: cell.width,
    height: 1,
    target: { kind: 'tab', tab: cell.tab },
  }));
}

function panelBox(layout: TaskViewLayout): Box {
  return { x: 0, y: PANEL_TOP, width: layout.columns, height: layout.panelRows };
}

/** Maps each Artifacts link region to its index in ArtifactsSummary.links through the row it sits on. */
function artifactLinkRegions(request: { box: Box; content: PaneContent | undefined; artifactRows: readonly number[] }): HitRegion[] {
  const { box, content, artifactRows } = request;
  const origin = bodyOrigin(box);
  return paneLinks(content, origin, box.height - 3).map((region) => {
    const row = (content?.scroll ?? 0) + region.y - origin.y;
    const index = artifactRows.indexOf(row);
    if (region.target.kind !== 'link' || index < 0) return region;
    return { ...region, target: { ...region.target, linkIndex: index } };
  });
}

function overviewRegions(layout: TaskViewLayout, panes: PaneContents, artifactRows: readonly number[]): HitRegion[] {
  const boxes = overviewCardBoxes(layout);
  const cards: readonly { box: Box; pane: PaneId }[] = [
    { box: boxes.brief, pane: 'overview-brief' },
    { box: boxes.decisions, pane: 'overview-decisions' },
    { box: boxes.liveChat, pane: 'overview-live-chat' },
  ];
  const plainCards = cards.flatMap(({ box, pane }) => [
    paneRegion(box, pane),
    ...paneLinks(panes[pane], bodyOrigin(box), box.height - 3),
  ]);
  return [
    ...plainCards,
    paneRegion(boxes.artifacts, 'overview-artifacts'),
    ...artifactLinkRegions({ box: boxes.artifacts, content: panes['overview-artifacts'], artifactRows }),
  ];
}

function chatRegions(layout: TaskViewLayout, panes: PaneContents): HitRegion[] {
  const box = panelBox(layout);
  const historyOrigin = { x: BODY_LEFT_OFFSET, y: PANEL_TOP + 1 };
  const input: Box = { x: 1, y: historyOrigin.y + layout.chatViewport, width: layout.columns - 2, height: CHAT_INPUT_ROWS };
  return [
    paneRegion(box, 'chat-history'),
    ...paneLinks(panes['chat-history'], historyOrigin, layout.chatViewport),
    paneRegion(input, 'chat-input'),
  ];
}

function textRegions(layout: TaskViewLayout, panes: PaneContents): HitRegion[] {
  const origin = { x: BODY_LEFT_OFFSET, y: PANEL_TOP + 1 };
  return [paneRegion(panelBox(layout), 'text'), ...paneLinks(panes.text, origin, layout.textViewport)];
}

function filesRegions(request: { layout: TaskViewLayout; state: ViewState; fileCount: number; panes: PaneContents }): HitRegion[] {
  const { layout, state, fileCount, panes } = request;
  const { listOuter, listRows, readerViewport } = layout.files;
  const list: Box = { x: 0, y: PANEL_TOP, width: listOuter, height: layout.panelRows };
  const reader: Box = { x: listOuter, y: PANEL_TOP, width: layout.columns - listOuter, height: layout.panelRows };
  const start = listWindowStart(state.file, fileCount, listRows);
  const shown = Math.max(Math.min(listRows, fileCount - start), 0);
  const rows = Array.from({ length: shown }, (_, index): HitRegion => ({
    x: 0,
    y: list.y + BODY_TOP_OFFSET + index,
    width: listOuter,
    height: 1,
    target: { kind: 'pane', pane: 'files-list', row: start + index },
  }));
  return [
    paneRegion(list, 'files-list'),
    ...rows,
    paneRegion(reader, 'files-reader'),
    ...paneLinks(panes['files-reader'], bodyOrigin(reader), readerViewport),
  ];
}

function panelRegions(request: {
  layout: TaskViewLayout;
  state: ViewState;
  fileCount: number;
  panes: PaneContents;
  artifactRows: readonly number[];
}): HitRegion[] {
  switch (request.state.tab) {
    case 'overview':
      return overviewRegions(request.layout, request.panes, request.artifactRows);
    case 'chat':
      return chatRegions(request.layout, request.panes);
    case 'brief':
    case 'log':
      return textRegions(request.layout, request.panes);
    case 'files':
      return filesRegions(request);
  }
}

/** Regions of the task view for the current tab, from the same layout and lines the components render. */
export function taskViewRegions(request: {
  layout: TaskViewLayout;
  /** Resolved. */
  state: ViewState;
  fileCount: number;
  /** What each pane of the current tab shows: lines and clamped scroll. */
  panes: PaneContents;
  /** Artifacts card: row index of each link (artifactLines().selectableRows). */
  artifactRows: readonly number[];
}): HitRegion[] {
  return [...tabRegions(request.fileCount), ...panelRegions(request)];
}

/** Regions of the dashboard: one row target per visible task, plus the detail pane. */
export function dashboardRegions(request: { layout: DashboardLayout; windowStart: number; taskCount: number }): HitRegion[] {
  const { layout, windowStart, taskCount } = request;
  const shown = Math.max(Math.min(layout.listRows, taskCount - windowStart), 0);
  const rows = Array.from({ length: shown }, (_, index): HitRegion => ({
    x: layout.list.x,
    y: layout.list.y + BODY_TOP_OFFSET + index,
    width: layout.list.width,
    height: 1,
    target: { kind: 'pane', pane: 'dashboard-list', row: windowStart + index },
  }));
  return [paneRegion(layout.list, 'dashboard-list'), ...rows, paneRegion(layout.detail, 'dashboard-detail')];
}
