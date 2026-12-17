import type { LayoutNode, SplitDirection, SplitNode, UiLayout } from './layout-schema.js';

import { clamp } from '../clamp.js';
import {
  type Box,
  dashboardBodyRows,
  type HeaderRows,
  type SplitMinimums,
  type SplitRatio,
  splitSizes,
  taskPanelBox,
  type TerminalSize,
} from '../screen-layout.js';
import { childPath, tabNodePath } from './node-path.js';
import { paneView, type ScreenId, type WidgetCatalog, type WidgetId, WIDGETS } from './widget-catalog.js';

export interface PaneBox {
  /** The pane's place in the layout, as in LayoutIssue.path. */
  readonly path: string;
  readonly widget: WidgetId;
  /** The view drawn: the one the pane names, else the widget's default. */
  readonly view: string;
  /** Index of the pane's tab; undefined on a screen without tabs. */
  readonly tab: number | undefined;
  readonly box: Box;
}

/** Outer cells along the axis the split divides. */
export interface DividerRange extends SplitMinimums {
  readonly total: number;
  /** Cells of the first child. */
  readonly first: number;
}

/** The two border columns, or border rows, where the children of a split meet. */
export interface DividerBox {
  /** Path of the split it belongs to. */
  readonly split: string;
  readonly direction: SplitDirection;
  readonly tab: number | undefined;
  readonly box: Box;
  readonly range: DividerRange;
}

/** Every tab has boxes, all in the same area: which tab shows is not part of the layout. */
export interface ScreenBoxes {
  readonly panes: readonly PaneBox[];
  readonly dividers: readonly DividerBox[];
}

/** A box for each pane and divider of one screen of a valid layout. */
export function screenBoxes(request: {
  readonly layout: UiLayout;
  readonly screen: ScreenId;
  readonly size: TerminalSize;
  /** Rows of the task view header; with its note when absent. The dashboard has no header. */
  readonly headerRows?: HeaderRows;
  readonly catalog?: WidgetCatalog;
}): ScreenBoxes {
  const { layout, screen, size, headerRows = 3, catalog = WIDGETS } = request;
  const root = layout[screen];
  const box = screen === 'dashboard' ? dashboardArea(size) : taskPanelBox(size, headerRows);

  if (root.type !== 'tabs') {
    return nodeBoxes(root, { path: screen, tab: undefined, box }, catalog);
  }

  return joinBoxes(
    root.children.map(({ node }, tab) => nodeBoxes(node, { path: tabNodePath(screen, tab), tab, box }, catalog))
  );
}

/** The cells the dashboard layout fills: everything but the rows that the screen always draws itself. */
function dashboardArea({ columns, rows }: TerminalSize): Box {
  return { x: 0, y: 0, width: columns, height: dashboardBodyRows(rows) };
}

interface Place {
  readonly path: string;
  readonly tab: number | undefined;
  readonly box: Box;
}

function nodeBoxes(node: LayoutNode, place: Place, catalog: WidgetCatalog): ScreenBoxes {
  if (node.type === 'pane') {
    return { panes: [{ ...place, widget: node.widget, view: paneView(node, catalog).name }], dividers: [] };
  }
  const { path, tab } = place;
  const [first, second] = node.children;
  const [firstBox, secondBox] = childBoxes(node, place.box, catalog);

  return joinBoxes([
    { panes: [], dividers: splitDividers(node, place, catalog) },
    nodeBoxes(first, { path: childPath(path, 0), tab, box: firstBox }, catalog),
    nodeBoxes(second, { path: childPath(path, 1), tab, box: secondBox }, catalog),
  ]);
}

export interface LeafBox {
  readonly node: LayoutNode;
  readonly box: Box;
}

/** A box for each topmost node `isLeaf` accepts, and for each other pane, in tree order. */
export function leafBoxes(
  { node, box }: LeafBox,
  isLeaf: (node: LayoutNode) => boolean,
  catalog: WidgetCatalog = WIDGETS
): readonly LeafBox[] {
  if (node.type === 'pane' || isLeaf(node)) {
    return [{ node, box }];
  }
  const isShort = box.height < minRows(node, box.width, catalog);
  const [firstBox, secondBox] = childBoxes(isShort ? withSmallestLeaves(node, isLeaf) : node, box, catalog);
  const [first, second] = node.children;

  return [
    ...leafBoxes({ node: first, box: firstBox }, isLeaf, catalog),
    ...leafBoxes({ node: second, box: secondBox }, isLeaf, catalog),
  ];
}

/** The split with one pane in place of each split that `isLeaf` accepts: such a leaf can show its panes in pages. */
function withSmallestLeaves(split: SplitNode, isLeaf: (node: LayoutNode) => boolean): SplitNode {
  const smallest = (node: LayoutNode): LayoutNode => {
    if (node.type === 'pane') {
      return node;
    }

    return isLeaf(node) ? firstPane(node) : withSmallestLeaves(node, isLeaf);
  };

  const [first, second] = split.children;

  return { ...split, children: [smallest(first), smallest(second)] };
}

function firstPane(node: LayoutNode): LayoutNode {
  return node.type === 'pane' ? node : firstPane(node.children[0]);
}

function joinBoxes(parts: readonly ScreenBoxes[]): ScreenBoxes {
  return { panes: parts.flatMap(part => part.panes), dividers: parts.flatMap(part => part.dividers) };
}

/** Outer columns of a row's children; undefined for a column, and for a row that stacks at this width. */
export function rowColumns(
  split: SplitNode,
  columns: number,
  catalog: WidgetCatalog = WIDGETS
): readonly [number, number] | undefined {
  if (arrangementOf(split, columns, catalog) !== 'row') {
    return undefined;
  }
  const first = firstColumns(split, columns, catalog);

  return [first, columns - first];
}

function childBoxes(split: SplitNode, box: Box, catalog: WidgetCatalog): readonly [Box, Box] {
  const { x, y, width, height } = box;
  const sideBySide = rowColumns(split, width, catalog);
  if (sideBySide !== undefined) {
    const [left, right] = sideBySide;

    return [
      { ...box, width: left },
      { ...box, x: x + left, width: right },
    ];
  }
  const top = firstRows(split, { columns: width, rows: height }, catalog);

  return [
    { ...box, height: top },
    { ...box, y: y + top, height: height - top },
  ];
}

/** One divider, or none when the split is stacked or one of its children is empty. */
function splitDividers(split: SplitNode, { path, tab, box }: Place, catalog: WidgetCatalog): DividerBox[] {
  const { direction } = split;
  const [first, second] = childBoxes(split, box, catalog);
  const empty = [first, second].some(child => child.width === 0 || child.height === 0);
  if (empty || arrangementOf(split, box.width, catalog) === 'stacked') {
    return [];
  }
  const divider = direction === 'row' ? { ...box, x: second.x - 1, width: 2 } : { ...box, y: second.y - 1, height: 2 };

  return [{ split: path, direction, tab, box: divider, range: dividerRange(split, box, catalog) }];
}

function dividerRange(split: SplitNode, box: Box, catalog: WidgetCatalog): DividerRange {
  const { width, height } = box;
  const [first, second] = split.children;
  const [firstBox] = childBoxes(split, box, catalog);
  if (split.direction === 'row') {
    return {
      total: width,
      first: firstBox.width,
      minFirst: minColumns(first, catalog),
      minSecond: minColumns(second, catalog),
    };
  }

  return {
    total: height,
    first: firstBox.height,
    minFirst: minRows(first, width, catalog),
    minSecond: minRows(second, width, catalog),
  };
}

/** stacked: a row too narrow for its children, drawn as a column that ignores the row's ratio. */
type Arrangement = 'stacked' | SplitDirection;

function arrangementOf(split: SplitNode, columns: number, catalog: WidgetCatalog): Arrangement {
  if (split.direction === 'column') {
    return 'column';
  }

  return columns < Math.max(split.stackBelow ?? 0, minColumns(split, catalog)) ? 'stacked' : 'row';
}

function minColumns(node: LayoutNode, catalog: WidgetCatalog): number {
  if (node.type === 'pane') {
    return paneView(node, catalog).minColumns;
  }
  const [first, second] = node.children;
  const widths = [minColumns(first, catalog), minColumns(second, catalog)] as const;

  return node.direction === 'row' ? widths[0] + widths[1] : Math.max(...widths);
}

/** Depends on the width, because a row that stacks needs the rows of both children. */
function minRows(node: LayoutNode, columns: number, catalog: WidgetCatalog): number {
  if (node.type === 'pane') {
    return paneView(node, catalog).minRows;
  }
  const [first, second] = node.children;
  if (arrangementOf(node, columns, catalog) !== 'row') {
    return minRows(first, columns, catalog) + minRows(second, columns, catalog);
  }
  const left = firstColumns(node, columns, catalog);

  return Math.max(minRows(first, left, catalog), minRows(second, columns - left, catalog));
}

/** Width of the first child of a split drawn side by side. */
function firstColumns(split: SplitNode, columns: number, catalog: WidgetCatalog): number {
  const [first, second] = split.children;

  return firstShare(columns, split.ratio, [
    widthWanted(first, columns, catalog),
    widthWanted(second, columns, catalog),
  ]);
}

function widthWanted(node: LayoutNode, columns: number, catalog: WidgetCatalog): Wanted {
  const preferred = node.type === 'pane' ? paneView(node, catalog).defaultColumns?.(columns) : undefined;

  return { min: minColumns(node, catalog), preferred };
}

/** Height of the first child of a column or of a stacked row. */
function firstRows(split: SplitNode, size: TerminalSize, catalog: WidgetCatalog): number {
  const [first, second] = split.children;
  const ratio = split.direction === 'column' ? split.ratio : undefined;

  return firstShare(size.rows, ratio, [heightWanted(first, size, catalog), heightWanted(second, size, catalog)]);
}

function heightWanted(node: LayoutNode, { columns, rows }: TerminalSize, catalog: WidgetCatalog): Wanted {
  const defaultRows = node.type === 'pane' ? paneView(node, catalog).defaultRows?.(rows) : undefined;
  const preferred = defaultRows === undefined ? undefined : Math.min(defaultRows, Math.floor(rows / 2));

  return { min: minRows(node, columns, catalog), preferred };
}

/** What one child of a split asks for, along the axis the split divides. */
interface Wanted {
  readonly min: number;
  readonly preferred: number | undefined;
}

/** Cells of `total` the first child gets; the second gets the rest. */
function firstShare(total: number, ratio: SplitRatio, [first, second]: readonly [Wanted, Wanted]): number {
  const needed = first.min + second.min;
  if (total < needed) {
    return clamp(Math.round((total * first.min) / needed), Math.min(1, total), Math.max(total - 1, 0));
  }

  const half = Math.round(total / 2);

  return splitSizes(total, ratio, {
    minFirst: first.min,
    minSecond: second.min,
    defaultFirst: () => first.preferred ?? (second.preferred === undefined ? half : total - second.preferred),
  }).first;
}
