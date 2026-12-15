import {
  BOX_BODY_LEFT,
  CARD_BODY_TOP,
  CARD_CHROME_ROWS,
  dashboardDivider,
  PANEL_BODY_TOP,
  listWindowStart,
  overviewCardBoxes,
  TAB_STRIP_ROW,
  taskViewPaneBoxes,
  type Box,
  type DashboardLayout,
  type TaskViewLayout,
} from './screen-layout.js';
import { tabStripCells, type ViewState, type ViewTab } from './task-view/task-view-state.js';
import type { StyledLine } from './text/styled-text.js';

export type PaneId =
  | 'overview-brief'
  | 'overview-artifacts'
  | 'overview-decisions'
  | 'overview-live-chat'
  | 'chat-history'
  | 'chat-input'
  | 'text'
  | 'context-list'
  | 'context-reader'
  | 'dashboard-list'
  | 'dashboard-detail';

export type HitTarget =
  | { readonly kind: 'tab'; readonly tab: ViewTab }
  /** row: content index at the hit row (context-list: file index; dashboard-list: task index). */
  | { readonly kind: 'pane'; readonly pane: PaneId; readonly row: number | undefined }
  /** linkIndex: index into ArtifactsSummary.links when the link is an Artifacts row. */
  | { readonly kind: 'link'; readonly url: string; readonly linkIndex: number | undefined }
  /** The border columns between the dashboard list and detail; a left press there starts a resize drag. */
  | { readonly kind: 'divider' };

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

function cardBodyOrigin(box: Box): Point {
  return { x: box.x + BOX_BODY_LEFT, y: box.y + CARD_BODY_TOP };
}

function panelBodyOrigin(box: Box): Point {
  return { x: box.x + BOX_BODY_LEFT, y: box.y + PANEL_BODY_TOP };
}

function cardBodyRows(box: Box): number {
  return box.height - CARD_CHROME_ROWS;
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

/** Maps each Artifacts link region to its index in ArtifactsSummary.links through the row it sits on. */
function artifactLinkRegions(request: { box: Box; content: PaneContent | undefined; artifactRows: readonly number[] }): HitRegion[] {
  const { box, content, artifactRows } = request;
  const origin = cardBodyOrigin(box);
  return paneLinks(content, origin, cardBodyRows(box)).map((region) => {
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
    ...paneLinks(panes[pane], cardBodyOrigin(box), cardBodyRows(box)),
  ]);
  return [
    ...plainCards,
    paneRegion(boxes.artifacts, 'overview-artifacts'),
    ...artifactLinkRegions({ box: boxes.artifacts, content: panes['overview-artifacts'], artifactRows }),
  ];
}

function chatRegions(layout: TaskViewLayout, panes: PaneContents): HitRegion[] {
  const { panel, chatInput } = taskViewPaneBoxes(layout);
  return [
    paneRegion(panel, 'chat-history'),
    ...paneLinks(panes['chat-history'], panelBodyOrigin(panel), layout.chatViewport),
    paneRegion(chatInput, 'chat-input'),
  ];
}

function textRegions(layout: TaskViewLayout, panes: PaneContents): HitRegion[] {
  const { panel } = taskViewPaneBoxes(layout);
  return [paneRegion(panel, 'text'), ...paneLinks(panes.text, panelBodyOrigin(panel), layout.textViewport)];
}

function contextRegions(request: { layout: TaskViewLayout; state: ViewState; fileCount: number; panes: PaneContents }): HitRegion[] {
  const { layout, state, fileCount, panes } = request;
  const { listRows, readerViewport } = layout.context;
  const { contextList: list, contextReader: reader } = taskViewPaneBoxes(layout);
  const start = listWindowStart(state.file, fileCount, listRows);
  const shown = Math.max(Math.min(listRows, fileCount - start), 0);
  const rows = Array.from({ length: shown }, (_, index): HitRegion => ({
    x: list.x,
    y: list.y + CARD_BODY_TOP + index,
    width: list.width,
    height: 1,
    target: { kind: 'pane', pane: 'context-list', row: start + index },
  }));
  return [
    paneRegion(list, 'context-list'),
    ...rows,
    paneRegion(reader, 'context-reader'),
    ...paneLinks(panes['context-reader'], cardBodyOrigin(reader), readerViewport),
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
    case 'context':
      return contextRegions(request);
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

/** Regions of the dashboard: one row target per visible task line, the detail pane, and the divider last so it wins. */
export function dashboardRegions(request: {
  layout: DashboardLayout;
  /** Task index shown on each visible list line, top first; undefined for a group heading. */
  lineTasks: readonly (number | undefined)[];
}): HitRegion[] {
  const { layout, lineTasks } = request;
  const rows = lineTasks.slice(0, Math.max(layout.listRows, 0)).flatMap((task, line): HitRegion[] => {
    if (task === undefined) return [];
    const y = layout.list.y + CARD_BODY_TOP + line;
    return [{ x: layout.list.x, y, width: layout.list.width, height: 1, target: { kind: 'pane', pane: 'dashboard-list', row: task } }];
  });
  const divider = dashboardDivider(layout);
  const dividerRegions: HitRegion[] = divider === undefined ? [] : [{ ...divider, target: { kind: 'divider' } }];
  return [paneRegion(layout.list, 'dashboard-list'), ...rows, paneRegion(layout.detail, 'dashboard-detail'), ...dividerRegions];
}
