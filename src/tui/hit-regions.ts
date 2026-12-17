import type { DashboardLayout } from './dashboard/dashboard-layout.js';
import type { TaskListEntry } from './dashboard/task-list-window.js';
import type { OverviewLayout } from './overview-layout.js';
import type { ViewState } from './task-view/task-view-state.js';
import type { StyledLine } from './text/styled-text.js';

import { FOLD_MARKER_WIDTH } from './dashboard/task-graph-lines.js';
import {
  type Box,
  BOX_BODY_LEFT,
  CARD_BODY_TOP,
  CARD_CHROME_ROWS,
  listWindowStart,
  PANEL_BODY_TOP,
  type TaskViewLayout,
  taskViewPaneBoxes,
} from './screen-layout.js';
import { hunkAtRow } from './task-view/files/hunk-selection.js';
import { OVERVIEW_CARD_SPECS, type OverviewCard } from './task-view/overview-card-specs.js';
import { tabStripCells, type TaskViewTabs } from './task-view/task-view-tabs.js';

export type PaneId =
  | 'chat-history'
  | 'chat-input'
  | 'context-list'
  | 'context-reader'
  | 'dashboard-detail'
  | 'dashboard-list'
  | 'files-diff'
  | 'files-input'
  | 'files-list'
  | 'text'
  | OverviewPaneId;

export type OverviewPaneId = `overview-${OverviewCard}`;

/** The Overview card each Overview pane draws. */
export const CARD_OF_PANE: Partial<Record<PaneId, OverviewCard>> = Object.fromEntries(
  OVERVIEW_CARD_SPECS.map(({ id }) => [overviewPane(id), id])
);

export function isOverviewPane(pane: PaneId): pane is OverviewPaneId {
  return CARD_OF_PANE[pane] !== undefined;
}

export function overviewPane(card: OverviewCard): OverviewPaneId {
  return `overview-${card}`;
}

export type HitTarget =
  /** tab: index of the tab. */
  | { readonly kind: 'tab'; readonly tab: number }
  /** row: content index at the hit row (context-list and files-list: file index; files-diff: hunk index; dashboard-list: task index). fold: on the fold marker of that row. */
  | { readonly kind: 'pane'; readonly pane: PaneId; readonly row: number | undefined; readonly fold?: true }
  /** linkIndex: index into ArtifactsSummary.links of a selectable link. card: the Overview card it is in. */
  | {
      readonly kind: 'link';
      readonly url: string;
      readonly linkIndex: number | undefined;
      readonly card: OverviewCard | undefined;
    }
  /** The borders between the dashboard list and detail; a left press there starts a resize drag. */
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
  return regions.findLast(region => contains(region, point))?.target;
}

function lineLinkRegions(line: StyledLine, origin: Point): HitRegion[] {
  const regions: HitRegion[] = [];
  let column = origin.x;

  for (const piece of line.spans) {
    if (piece.url !== undefined && piece.text.length > 0) {
      const target: HitTarget = { kind: 'link', url: piece.url, linkIndex: undefined, card: undefined };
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

function tabRegions(tabs: TaskViewTabs, fileCount: number, stripRow: number): HitRegion[] {
  return tabStripCells(tabs, fileCount).map(cell => ({
    x: cell.start,
    y: stripRow,
    width: cell.width,
    height: 1,
    target: { kind: 'tab', tab: cell.tab },
  }));
}

/** Names the card of an Overview link and, in Links, which selectable link it is; a link may wrap onto many rows. */
function overviewLink(region: HitRegion, card: OverviewCard, artifactUrls: readonly string[]): HitRegion {
  const { target } = region;
  if (target.kind !== 'link') {
    return region;
  }
  const index = card === 'links' ? artifactUrls.indexOf(target.url) : -1;

  return { ...region, target: { ...target, card, linkIndex: index < 0 ? undefined : index } };
}

function overviewRegions({ boxes }: OverviewLayout, panes: PaneContents, artifactUrls: readonly string[]): HitRegion[] {
  return OVERVIEW_CARD_SPECS.flatMap(({ id }) => {
    const box = boxes[id];
    if (box === undefined) {
      return [];
    }
    const pane = overviewPane(id);
    const links = paneLinks(panes[pane], cardBodyOrigin(box), cardBodyRows(box));

    return [paneRegion(box, pane), ...links.map(region => overviewLink(region, id, artifactUrls))];
  });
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

/** One region per line that has an item, under the card's first inner row; row = the item's index. */
function lineItemRegions(request: {
  box: Box;
  pane: PaneId;
  rows: number;
  /** Item index on each visible line, top first; undefined for a line without one. */
  lineItems: readonly (number | undefined)[];
}): HitRegion[] {
  const { box, pane, rows, lineItems } = request;

  return lineItems.slice(0, Math.max(rows, 0)).flatMap((item, line): HitRegion[] => {
    if (item === undefined) {
      return [];
    }
    const y = box.y + CARD_BODY_TOP + line;

    return [{ x: box.x, y, width: box.width, height: 1, target: { kind: 'pane', pane, row: item } }];
  });
}

/** One region per visible list row under the card's first inner row; row = the item's index. */
function listRowRegions(request: {
  box: Box;
  pane: PaneId;
  rows: number;
  count: number;
  selected: number;
}): HitRegion[] {
  const { box, pane, rows, count, selected } = request;
  const start = listWindowStart(selected, count, rows);
  const shown = Math.max(Math.min(rows, count - start), 0);

  const lineItems = Array.from({ length: shown }, (_, index) => start + index);

  return lineItemRegions({ box, pane, rows, lineItems });
}

function contextRegions(request: {
  layout: TaskViewLayout;
  state: ViewState;
  fileCount: number;
  panes: PaneContents;
}): HitRegion[] {
  const { layout, state, fileCount, panes } = request;
  const { listRows, readerViewport } = layout.context;
  const { contextList: list, contextReader: reader } = taskViewPaneBoxes(layout);

  return [
    paneRegion(list, 'context-list'),
    ...listRowRegions({ box: list, pane: 'context-list', rows: listRows, count: fileCount, selected: state.file }),
    paneRegion(reader, 'context-reader'),
    ...paneLinks(panes['context-reader'], cardBodyOrigin(reader), readerViewport),
  ];
}

/** What the Files tab shows, beside the diff's lines. */
export interface FilesRegionsInput {
  /** File index on each visible list line, top first; undefined for a directory row. */
  readonly listFiles: readonly (number | undefined)[];
  readonly hunkRows: readonly number[];
}

/** One region per visible diff row; row = the hunk it belongs to. */
function diffRowRegions(
  layout: TaskViewLayout,
  content: PaneContent | undefined,
  hunkRows: readonly number[]
): HitRegion[] {
  if (content === undefined || hunkRows.length === 0) {
    return [];
  }
  const { diff, diffViewport } = layout.files;
  const shown = Math.max(Math.min(diffViewport, content.lines.length - content.scroll), 0);

  return Array.from({ length: shown }, (_, index) => ({
    x: diff.x,
    y: diff.y + CARD_BODY_TOP + index,
    width: diff.width,
    height: 1,
    target: { kind: 'pane', pane: 'files-diff', row: hunkAtRow(hunkRows, content.scroll + index) },
  }));
}

function filesRegions(request: {
  layout: TaskViewLayout;
  panes: PaneContents;
  changes: FilesRegionsInput;
}): HitRegion[] {
  const { layout, panes, changes } = request;
  const { list, diff, input, listRows } = layout.files;

  return [
    paneRegion(list, 'files-list'),
    ...lineItemRegions({ box: list, pane: 'files-list', rows: listRows, lineItems: changes.listFiles }),
    paneRegion(diff, 'files-diff'),
    ...diffRowRegions(layout, panes['files-diff'], changes.hunkRows),
    ...(input === undefined ? [] : [paneRegion(input, 'files-input')]),
  ];
}

const NO_CHANGES: FilesRegionsInput = { listFiles: [], hunkRows: [] };

function panelRegions(request: {
  layout: TaskViewLayout;
  overview: OverviewLayout | undefined;
  state: ViewState;
  fileCount: number;
  panes: PaneContents;
  artifactUrls: readonly string[];
  changes?: FilesRegionsInput;
}): HitRegion[] {
  switch (request.state.tab) {
    case 'overview':
      return request.overview === undefined
        ? []
        : overviewRegions(request.overview, request.panes, request.artifactUrls);
    case 'chat':
      return chatRegions(request.layout, request.panes);
    case 'brief':
    case 'log':
      return textRegions(request.layout, request.panes);
    case 'context':
      return contextRegions(request);
    case 'files':
      return filesRegions({ ...request, changes: request.changes ?? NO_CHANGES });
  }
}

/** Regions of the task view for the current tab, from the same layout and lines the components render. */
export function taskViewRegions(request: {
  layout: TaskViewLayout;
  tabs: TaskViewTabs;
  /** Set while the shown tab holds cards. */
  overview: OverviewLayout | undefined;
  /** Resolved. */
  state: ViewState;
  fileCount: number;
  /** What each pane of the current tab shows: lines and clamped scroll. */
  panes: PaneContents;
  /** Url of each selectable link, in ArtifactsSummary.links order. */
  artifactUrls: readonly string[];
  /** Files tab only. */
  changes?: FilesRegionsInput;
}): HitRegion[] {
  return [...tabRegions(request.tabs, request.fileCount, request.layout.headerRows), ...panelRegions(request)];
}

interface DashboardRegionsRequest {
  layout: DashboardLayout;
  /** The visible list lines, top first. */
  lineEntries: readonly (TaskListEntry | undefined)[];
  /** Text column of the fold marker; undefined in the flat list. */
  foldColumn: number | undefined;
}

/** One region per fold marker on a visible list line. */
function foldMarkerRegions({ layout, lineEntries, foldColumn }: DashboardRegionsRequest): HitRegion[] {
  if (foldColumn === undefined) {
    return [];
  }
  const origin = cardBodyOrigin(layout.list);

  return lineEntries.slice(0, Math.max(layout.listRows, 0)).flatMap((entry, line): HitRegion[] => {
    if (entry?.kind !== 'task' || entry.node === undefined || entry.node.fold.kind === 'none') {
      return [];
    }
    const target: HitTarget = { kind: 'pane', pane: 'dashboard-list', row: entry.index, fold: true };

    return [{ x: origin.x + foldColumn, y: origin.y + line, width: FOLD_MARKER_WIDTH, height: 1, target }];
  });
}

/**
 * Regions of the dashboard: one row target per visible task line with its fold marker after it, the detail pane, and
 * the divider last so it wins.
 */
export function dashboardRegions(request: DashboardRegionsRequest): HitRegion[] {
  const { layout, lineEntries } = request;
  const lineItems = lineEntries.map(entry => (entry?.kind === 'task' ? entry.index : undefined));
  const { divider } = layout;
  const dividerRegions: HitRegion[] = divider === undefined ? [] : [{ ...divider.box, target: { kind: 'divider' } }];

  return [
    paneRegion(layout.list, 'dashboard-list'),
    ...lineItemRegions({ box: layout.list, pane: 'dashboard-list', rows: layout.listRows, lineItems }),
    ...foldMarkerRegions(request),
    paneRegion(layout.detail, 'dashboard-detail'),
    ...dividerRegions,
  ];
}
