import { describe, expect, it } from 'vitest';

import type { LayoutNode, UiLayout } from './layout-schema.js';
import type { WidgetCatalog, WidgetId } from './widget-catalog.js';

import { column, DEFAULT_TABS, pane, row, TWO_VIEW_LOG_CATALOG } from '../../testing/layout-trees.js';
import { requiredValue } from '../../testing/required-value.js';
import {
  type Box,
  dashboardBodyRows,
  panelTop,
  taskPanelBox,
  taskPanelRows,
  type TerminalSize,
} from '../screen-layout.js';
import { INITIAL_VIEW } from '../task-view/task-view-state.js';
import { shownCards } from '../task-view/task-view-tabs.js';
import { DEFAULT_LAYOUT } from './default-layout.js';
import { leafBoxes, rowColumns, screenBoxes, type ScreenBoxes } from './screen-boxes.js';

const LIST = pane('task-list');
const DETAIL = pane('task-detail');

const SIZES: readonly TerminalSize[] = [
  { columns: 80, rows: 24 },
  { columns: 100, rows: 24 },
  { columns: 120, rows: 40 },
  { columns: 200, rows: 60 },
];

function withDashboard(dashboard: LayoutNode): UiLayout {
  return { ...DEFAULT_LAYOUT, dashboard };
}

function dashboardBoxes(layout: UiLayout, size: TerminalSize): ScreenBoxes {
  return screenBoxes({ layout, screen: 'dashboard', size });
}

function taskViewBoxes(taskView: UiLayout['taskView'], columns: number, catalog?: WidgetCatalog): ScreenBoxes {
  return screenBoxes({
    layout: { ...DEFAULT_LAYOUT, taskView },
    screen: 'taskView',
    size: { columns, rows: 40 },
    catalog,
  });
}

function boxOf(boxes: ScreenBoxes, widget: WidgetId): Box | undefined {
  return boxes.panes.find(found => found.widget === widget)?.box;
}

/** As many cells as the area and every cell of the area: so no overlap, and nothing outside it. */
function fillsExactly(boxes: readonly Box[], area: Box): boolean {
  const cells = boxes.flatMap(cellsOf);
  const covered = new Set(cells);

  return cells.length === area.width * area.height && cellsOf(area).every(cell => covered.has(cell));
}

function cellsOf({ x, y, width, height }: Box): string[] {
  return Array.from(
    { length: width * height },
    (_, index) => `${x + (index % width)},${y + Math.floor(index / width)}`
  );
}

describe('the default dashboard', () => {
  it.each([80, 119, 120, 200])('names its divider at %i columns', columns => {
    const boxes = dashboardBoxes(DEFAULT_LAYOUT, { columns, rows: 40 });

    expect(boxes.dividers.map(divider => divider.split)).toEqual(['dashboard']);
  });

  it.each([
    { ratio: undefined, rows: 24, list: 8 },
    { ratio: undefined, rows: 40, list: 15 },
    { ratio: undefined, rows: 60, list: 23 },
    { ratio: 0.1, rows: 40, list: 4 },
    { ratio: 0.3, rows: 40, list: 11 },
    { ratio: 0.5, rows: 40, list: 19 },
    { ratio: 0.95, rows: 40, list: 27 },
  ])('gives the list $list rows of $rows with a ratio of $ratio', ({ ratio, rows, list }) => {
    const boxes = dashboardBoxes(withDashboard(column(LIST, DETAIL, { ratio })), { columns: 120, rows });

    expect(boxOf(boxes, 'task-list')).toEqual({ x: 0, y: 0, width: 120, height: list });
    expect(boxOf(boxes, 'task-detail')).toEqual({ x: 0, y: list, width: 120, height: rows - 3 - list });
  });
});

describe('a split', () => {
  it.each([
    { ratio: undefined, detail: 88, list: 72 },
    { ratio: 0.1, detail: 40, list: 120 },
    { ratio: 0.95, detail: 130, list: 30 },
  ])("keeps each widget's minimum when the panes are swapped, ratio $ratio", ({ ratio, detail, list }) => {
    const boxes = dashboardBoxes(withDashboard(row(DETAIL, LIST, { ratio })), { columns: 160, rows: 40 });

    expect(boxOf(boxes, 'task-detail')).toEqual({ x: 0, y: 0, width: detail, height: 37 });
    expect(boxOf(boxes, 'task-list')).toEqual({ x: detail, y: 0, width: list, height: 37 });
  });

  it.each([
    { cause: 'stackBelow', stackBelow: 120, columns: 119, listWidth: 119 },
    { cause: 'stackBelow', stackBelow: 120, columns: 120, listWidth: 54 },
    { cause: 'the minimum widths', stackBelow: undefined, columns: 69, listWidth: 69 },
    { cause: 'the minimum widths', stackBelow: undefined, columns: 70, listWidth: 30 },
  ])('stacks below $cause: the list is $listWidth of $columns columns', ({ stackBelow, columns, listWidth }) => {
    const layout = withDashboard(row(LIST, DETAIL, { stackBelow, ratio: undefined }));

    const boxes = dashboardBoxes(layout, { columns, rows: 40 });

    expect(boxOf(boxes, 'task-list')?.width).toBe(listWidth);
    expect(boxOf(boxes, 'task-detail')?.x).toBe(listWidth === columns ? 0 : listWidth);
  });

  it('stacks a nested split on its own width', () => {
    const inner = row(pane('brief'), pane('log'), { stackBelow: 80 });

    const boxes = taskViewBoxes(row(pane('chat'), inner), 120);

    expect(boxOf(boxes, 'chat')).toEqual({ x: 0, y: panelTop(3), width: 60, height: 33 });
    expect(boxOf(boxes, 'brief')).toEqual({ x: 60, y: panelTop(3), width: 60, height: 17 });
    expect(boxOf(boxes, 'log')).toEqual({ x: 60, y: panelTop(3) + 17, width: 60, height: 16 });
    expect(boxes.dividers.map(divider => divider.split)).toEqual(['taskView']);
  });

  it('shrinks the panes of a column too short for their minimums', () => {
    const boxes = screenBoxes({
      layout: { ...DEFAULT_LAYOUT, taskView: column(pane('chat'), pane('files')) },
      screen: 'taskView',
      size: { columns: 80, rows: 17 },
    });

    expect(boxes.panes.map(found => found.box.height)).toEqual([4, 6]);
  });

  it('sizes a pane by its view', () => {
    const narrow = taskViewBoxes(row(pane('chat'), pane('log')), 100, TWO_VIEW_LOG_CATALOG);
    const wide = taskViewBoxes(row(pane('chat'), pane('log', 'wide')), 100, TWO_VIEW_LOG_CATALOG);

    expect(narrow.panes.map(found => [found.view, found.box.width])).toEqual([
      ['conversation', 50],
      ['narrow', 50],
    ]);

    expect(wide.panes.map(found => [found.view, found.box.width])).toEqual([
      ['conversation', 100],
      ['wide', 100],
    ]);
  });
});

describe('screenBoxes', () => {
  const dashboards = [
    { name: 'the default', dashboard: DEFAULT_LAYOUT.dashboard },
    { name: 'a row', dashboard: row(LIST, DETAIL) },
    { name: 'a swapped row', dashboard: row(DETAIL, LIST) },
    ...[0.05, 0.5, 0.95].map(ratio => ({ name: `a column at ${ratio}`, dashboard: column(LIST, DETAIL, { ratio }) })),
  ];

  it.each(dashboards.flatMap(dashboard => SIZES.map(size => ({ ...dashboard, ...size }))))(
    'fills $columns x $rows without overlap: $name',
    ({ dashboard, columns, rows }) => {
      const boxes = dashboardBoxes(withDashboard(dashboard), { columns, rows });

      const area = { x: 0, y: 0, width: columns, height: dashboardBodyRows(rows) };

      expect(
        fillsExactly(
          boxes.panes.map(found => found.box),
          area
        )
      ).toBe(true);
    }
  );

  it.each(SIZES)('fills every default tab at $columns x $rows without overlap', size => {
    const { panes } = screenBoxes({ layout: DEFAULT_LAYOUT, screen: 'taskView', size });

    const area = { x: 0, y: panelTop(3), width: size.columns, height: taskPanelRows(size.rows, 3) };

    const tabsNotFilled = [0, 1, 2, 3, 4, 5].filter(tab => {
      const boxes = panes.filter(found => found.tab === tab).map(found => found.box);

      return !fillsExactly(boxes, area);
    });

    expect(tabsNotFilled).toEqual([]);
  });

  it.each([8, 12, 24, 40, 60].flatMap(rows => ([2, 3] as const).map(headerRows => ({ rows, headerRows }))))(
    'gives the task view the area under its tab strip at $rows rows, header $headerRows',
    ({ rows, headerRows }) => {
      const size = { columns: 100, rows };
      const layout = { ...DEFAULT_LAYOUT, taskView: pane('chat') };

      const boxes = screenBoxes({ layout, screen: 'taskView', size, headerRows });

      expect(boxOf(boxes, 'chat')).toEqual(taskPanelBox(size, headerRows));
    }
  );

  it('gives every pane a box and names the split of each divider', () => {
    const boxes = screenBoxes({ layout: DEFAULT_LAYOUT, screen: 'taskView', size: { columns: 120, rows: 40 } });

    expect(boxes.panes.map(({ tab, widget, path }) => [tab, widget, path])).toEqual([
      [0, 'stage-times', 'taskView.children.0.node.children.0.children.0'],
      [0, 'sent-back', 'taskView.children.0.node.children.0.children.1'],
      [0, 'now', 'taskView.children.0.node.children.1.children.0'],
      [0, 'changes', 'taskView.children.0.node.children.1.children.1.children.0'],
      [0, 'links', 'taskView.children.0.node.children.1.children.1.children.1.children.0'],
      [0, 'decisions', 'taskView.children.0.node.children.1.children.1.children.1.children.1.children.0'],
      [0, 'brief-card', 'taskView.children.0.node.children.1.children.1.children.1.children.1.children.1'],
      [1, 'chat', 'taskView.children.1.node'],
      [2, 'brief', 'taskView.children.2.node'],
      [3, 'context', 'taskView.children.3.node'],
      [4, 'files', 'taskView.children.4.node'],
      [5, 'log', 'taskView.children.5.node'],
      [6, 'timing', 'taskView.children.6.node'],
    ]);

    expect(boxes.dividers.map(({ tab, split, direction }) => [tab, split, direction])).toEqual([
      [0, 'taskView.children.0.node', 'row'],
      [0, 'taskView.children.0.node.children.0', 'column'],
      [0, 'taskView.children.0.node.children.1', 'column'],
      [0, 'taskView.children.0.node.children.1.children.1', 'column'],
      [0, 'taskView.children.0.node.children.1.children.1.children.1', 'column'],
      [0, 'taskView.children.0.node.children.1.children.1.children.1.children.1', 'column'],
    ]);
  });

  it('puts the divider of a column on the two border rows where its panes meet', () => {
    const boxes = dashboardBoxes(withDashboard(column(LIST, DETAIL, { ratio: 0.5 })), { columns: 80, rows: 40 });

    expect(boxes.dividers).toEqual([
      {
        split: 'dashboard',
        direction: 'column',
        tab: undefined,
        box: { x: 0, y: 18, width: 80, height: 2 },
        range: { total: 37, first: 19, minFirst: 4, minSecond: 10 },
      },
    ]);
  });

  it('gives the divider of a row its range in columns, first child first', () => {
    const boxes = dashboardBoxes(withDashboard(row(DETAIL, LIST, { ratio: 0.5 })), { columns: 160, rows: 40 });

    expect(boxes.dividers).toEqual([
      {
        split: 'dashboard',
        direction: 'row',
        tab: undefined,
        box: { x: 79, y: 0, width: 2, height: 37 },
        range: { total: 160, first: 80, minFirst: 40, minSecond: 30 },
      },
    ]);
  });

  it('has no divider when one of the panes is empty', () => {
    const boxes = dashboardBoxes(withDashboard(column(LIST, DETAIL)), { columns: 80, rows: 4 });

    expect(boxes.panes.map(found => found.box.height)).toEqual([0, 1]);
    expect(boxes.dividers).toEqual([]);
  });
});

describe('leafBoxes', () => {
  const CARDS = requiredValue(shownCards(DEFAULT_TABS, INITIAL_VIEW), 'default cards').node;
  const isCards = (node: LayoutNode) => node === CARDS;

  const trees = [
    { name: 'views in a row', node: row(pane('chat'), pane('log')) },
    { name: 'a column beside a view', node: row(column(pane('brief'), pane('log')), pane('chat')) },
    { name: 'cards beside two views', node: row(CARDS, column(pane('files'), pane('chat'))) },
    { name: 'cards over a view', node: column(CARDS, pane('chat'), { ratio: 0.3 }) },
  ];

  it.each(trees.flatMap(tree => SIZES.map(size => ({ ...tree, ...size }))))(
    'fills the area with the leaves at $columns x $rows: $name',
    ({ node, columns, rows }) => {
      const area = taskPanelBox({ columns, rows }, 3);

      const leaves = leafBoxes({ node, box: area }, isCards);

      expect(
        fillsExactly(
          leaves.map(leaf => leaf.box),
          area
        )
      ).toBe(true);
    }
  );

  it('names the leaves in tree order, an accepted split as one', () => {
    const [chat, log] = [pane('chat'), pane('log')];

    const leaves = leafBoxes(
      { node: row(chat, column(CARDS, log)), box: { x: 0, y: 5, width: 160, height: 50 } },
      isCards
    );

    expect(leaves.map(leaf => leaf.node)).toEqual([chat, CARDS, log]);
  });

  it('leaves Chat its rows under cards that page', () => {
    const area = taskPanelBox({ columns: 80, rows: 24 }, 3);

    const [, chat] = leafBoxes({ node: column(CARDS, pane('chat')), box: area }, isCards);

    expect(chat?.box.height).toBeGreaterThanOrEqual(6);
  });
});

describe('rowColumns', () => {
  const CARDS = row(pane('now'), pane('links'), { ratio: 0.6, stackBelow: 100 });

  it('divides the columns by the ratio', () => {
    expect(rowColumns(CARDS, 101)).toEqual([61, 40]);
  });

  it.each([
    { split: 'a row below its stackBelow', node: CARDS, columns: 99 },
    { split: 'a row too narrow for its children', node: row(pane('now'), pane('links')), columns: 47 },
    { split: 'a column', node: column(pane('now'), pane('links')), columns: 200 },
  ])('has none for $split', ({ node, columns }) => {
    expect(rowColumns(node, columns)).toBeUndefined();
  });
});
