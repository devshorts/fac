import type { DashboardLayout } from './dashboard/dashboard-layout.js';
import type { TaskListEntry } from './dashboard/task-list-window.js';
import type { OverviewLayout } from './overview-layout.js';
import type { SingleView, ViewState, ViewTab } from './task-view/task-view-state.js';
import type { StyledLine } from './text/styled-text.js';

import { FOLD_MARKER_WIDTH } from './dashboard/task-graph-lines.js';
import {
  type Box,
  BOX_BODY_LEFT,
  CARD_BODY_TOP,
  CARD_CHROME_ROWS,
  type HeaderRows,
  listWindowStart,
  PANEL_BODY_TOP,
  type TaskViewLayout,
  taskViewPaneBoxes,
  viewportFor,
} from './screen-layout.js';
import { hunkAtRow } from './task-view/files/hunk-selection.js';
import { OVERVIEW_CARD_SPECS, type OverviewCard } from './task-view/overview-card-specs.js';
import { tabStripCells, type TaskViewTabs } from './task-view/task-view-tabs.js';

export type PaneId =
  | 'brief-text'
  | 'chat-history'
  | 'chat-input'
  | 'context-list'
  | 'context-reader'
  | 'dashboard-detail'
  | 'dashboard-list'
  | 'files-diff'
  | 'files-input'
  | 'files-list'
  | 'gate-panel'
  | 'log-text'
  | 'timing-text'
  | OverviewPaneId;

export type OverviewPaneId = `overview-${OverviewCard}`;

/** The Overview card each Overview pane draws. */
export const CARD_OF_PANE: Partial<Record<PaneId, OverviewCard>> = Object.fromEntries(
  OVERVIEW_CARD_SPECS.map(({ id }) => [overviewPane(id), id])
);

export function isOverviewPane(pane: PaneId): pane is OverviewPaneId {
  return CARD_OF_PANE[pane] !== undefined;
}

const VIEW_OF_PANE: Readonly<Record<Exclude<PaneId, OverviewPaneId>, Exclude<ViewTab, 'overview'> | undefined>> = {
  'brief-text': 'brief',
  'chat-history': 'chat',
  'chat-input': 'chat',
  'context-list': 'context',
  'context-reader': 'context',
  'dashboard-detail': undefined,
  'dashboard-list': undefined,
  'files-diff': 'files',
  'files-input': 'files',
  'files-list': 'files',
  'gate-panel': 'gate',
  'log-text': 'log',
  'timing-text': 'timing',
};

/** The task view's view that draws the pane; undefined for a pane of the dashboard. */
export function viewOfPane(pane: PaneId): ViewTab | undefined {
  return isOverviewPane(pane) ? 'overview' : VIEW_OF_PANE[pane];
}

export function overviewPane(card: OverviewCard): OverviewPaneId {
  return `overview-${card}`;
}

export type HitTarget =
  /** tab: index of the tab. */
  | { readonly kind: 'tab'; readonly tab: number }
  /** row: content index at the hit row (context-list: file index; files-list: tree row index; files-diff: hunk index; dashboard-list: task index). fold: on the fold marker of that row. */
  | { readonly kind: 'pane'; readonly pane: PaneId; readonly row: number | undefined; readonly fold?: true }
  /** linkIndex: index into ArtifactsSummary.links of a selectable link. pane: the pane it is in. */
  | {
      readonly kind: 'link';
      readonly url: string;
      readonly linkIndex: number | undefined;
      readonly pane: PaneId;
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

function lineLinkRegions(line: StyledLine, origin: Point, pane: PaneId): HitRegion[] {
  const regions: HitRegion[] = [];
  let column = origin.x;

  for (const piece of line.spans) {
    if (piece.url !== undefined && piece.text.length > 0) {
      const target: HitTarget = { kind: 'link', url: piece.url, linkIndex: undefined, pane };
      regions.push({ x: column, y: origin.y, width: piece.text.length, height: 1, target });
    }
    column += piece.text.length;
  }

  return regions;
}

/** One region per visible span with `url`, from the lines a pane shows starting at `scroll`. */
export function linkRegions(request: {
  pane: PaneId;
  lines: readonly StyledLine[];
  scroll: number;
  origin: Point;
  height: number;
}): HitRegion[] {
  const { pane, lines, scroll, origin, height } = request;
  const visible = lines.slice(scroll, scroll + Math.max(height, 0));

  return visible.flatMap((line, index) => lineLinkRegions(line, { x: origin.x, y: origin.y + index }, pane));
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

function paneLinks(contents: PaneContents, pane: PaneId, body: { origin: Point; height: number }): HitRegion[] {
  const content = contents[pane];

  return content === undefined ? [] : linkRegions({ pane, lines: content.lines, scroll: content.scroll, ...body });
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

/** Says which selectable link a region of the Links card is; a link may wrap onto many rows. */
function selectableLink(region: HitRegion, artifactUrls: readonly string[]): HitRegion {
  const { target } = region;
  if (target.kind !== 'link') {
    return region;
  }
  const index = artifactUrls.indexOf(target.url);

  return { ...region, target: { ...target, linkIndex: index < 0 ? undefined : index } };
}

function overviewRegions({ boxes }: OverviewLayout, panes: PaneContents, artifactUrls: readonly string[]): HitRegion[] {
  return OVERVIEW_CARD_SPECS.flatMap(({ id }) => {
    const box = boxes[id];
    if (box === undefined) {
      return [];
    }
    const pane = overviewPane(id);
    const links = paneLinks(panes, pane, { origin: cardBodyOrigin(box), height: cardBodyRows(box) });

    return [
      paneRegion(box, pane),
      ...(id === 'links' ? links.map(region => selectableLink(region, artifactUrls)) : links),
    ];
  });
}

function chatRegions(layout: TaskViewLayout, panes: PaneContents): HitRegion[] {
  const { panel, chatInput } = taskViewPaneBoxes(layout);

  return [
    paneRegion(panel, 'chat-history'),
    ...paneLinks(panes, 'chat-history', { origin: panelBodyOrigin(panel), height: layout.chatViewport }),
    paneRegion(chatInput, 'chat-input'),
  ];
}

function textRegions(
  { panel, textViewport }: TaskViewLayout,
  panes: PaneContents,
  pane: 'brief-text' | 'log-text' | 'timing-text'
): HitRegion[] {
  return [paneRegion(panel, pane), ...paneLinks(panes, pane, { origin: panelBodyOrigin(panel), height: textViewport })];
}

function gateRegions(layout: TaskViewLayout, panes: PaneContents): HitRegion[] {
  const { panel } = taskViewPaneBoxes(layout);
  const body = { origin: panelBodyOrigin(panel), height: viewportFor('gate', layout) };

  return [paneRegion(panel, 'gate-panel'), ...paneLinks(panes, 'gate-panel', body)];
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
  state: Pick<ViewState, 'file'>;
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
    ...paneLinks(panes, 'context-reader', { origin: cardBodyOrigin(reader), height: readerViewport }),
  ];
}

/** What the Files tab shows, beside the diff's lines. */
export interface FilesRegionsInput {
  /** Tree row index of each visible list line, top first. */
  readonly listItems: readonly number[];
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
    ...lineItemRegions({ box: list, pane: 'files-list', rows: listRows, lineItems: changes.listItems }),
    paneRegion(diff, 'files-diff'),
    ...diffRowRegions(layout, panes['files-diff'], changes.hunkRows),
    ...(input === undefined ? [] : [paneRegion(input, 'files-input')]),
  ];
}

const NO_CHANGES: FilesRegionsInput = { listItems: [], hunkRows: [] };

/** One pane of the shown tab, from the layout and lines its component draws. */
export type PaneRegionsInput =
  | {
      readonly kind: 'cards';
      readonly panel: Box;
      readonly overview: OverviewLayout;
      readonly contents: PaneContents;
    }
  | { readonly kind: 'gate'; readonly layout: TaskViewLayout; readonly contents: PaneContents }
  | {
      readonly kind: 'view';
      readonly view: SingleView;
      readonly layout: TaskViewLayout;
      /** Resolved. */
      readonly state: Pick<ViewState, 'file'>;
      readonly contents: PaneContents;
    };

interface TaskViewRegionsRequest {
  tabs: TaskViewTabs;
  fileCount: number;
  headerRows: HeaderRows;
  /** The panes of the shown tab. */
  panes: readonly PaneRegionsInput[];
  /** Url of each selectable link, in ArtifactsSummary.links order. */
  artifactUrls: readonly string[];
  /** Set while Files is on screen. */
  changes?: FilesRegionsInput;
}

function viewRegions(
  { view, layout, state, contents }: Extract<PaneRegionsInput, { kind: 'view' }>,
  { fileCount, changes = NO_CHANGES }: Pick<TaskViewRegionsRequest, 'changes' | 'fileCount'>
): HitRegion[] {
  switch (view) {
    case 'chat':
      return chatRegions(layout, contents);
    case 'brief':
      return textRegions(layout, contents, 'brief-text');
    case 'log':
      return textRegions(layout, contents, 'log-text');
    case 'timing':
      return textRegions(layout, contents, 'timing-text');
    case 'context':
      return contextRegions({ layout, state, fileCount, panes: contents });
    case 'files':
      return filesRegions({ layout, panes: contents, changes });
  }
}

/** The part of the region inside `box`; none when they do not meet. */
function clipRegion(region: HitRegion, box: Box): HitRegion[] {
  const x = Math.max(region.x, box.x);
  const y = Math.max(region.y, box.y);
  const width = Math.min(region.x + region.width, box.x + box.width) - x;
  const height = Math.min(region.y + region.height, box.y + box.height) - y;

  return width > 0 && height > 0 ? [{ ...region, x, y, width, height }] : [];
}

function paneRegions(pane: PaneRegionsInput, request: TaskViewRegionsRequest): HitRegion[] {
  if (pane.kind === 'cards') {
    return overviewRegions(pane.overview, pane.contents, request.artifactUrls).flatMap(region =>
      clipRegion(region, pane.panel)
    );
  }
  const regions = pane.kind === 'gate' ? gateRegions(pane.layout, pane.contents) : viewRegions(pane, request);

  return regions.flatMap(region => clipRegion(region, pane.layout.panel));
}

/** Regions of the tab strip and of each pane of the shown tab, none outside its pane. */
export function taskViewRegions(request: TaskViewRegionsRequest): HitRegion[] {
  return [
    ...tabRegions(request.tabs, request.fileCount, request.headerRows),
    ...request.panes.flatMap(pane => paneRegions(pane, request)),
  ];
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
