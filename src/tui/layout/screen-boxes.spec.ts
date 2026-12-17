import { describe, expect, it } from 'vitest';

import type { LayoutNode, UiLayout } from './layout-schema.js';
import type { WidgetCatalog, WidgetId } from './widget-catalog.js';

import { column, pane, row, TWO_VIEW_LOG_CATALOG } from '../../testing/layout-trees.js';
import {
  type Box,
  dashboardBodyRows,
  dashboardDivider,
  dashboardLayout,
  panelTop,
  type SplitRatio,
  taskPanelRows,
  taskViewLayout,
  taskViewPaneBoxes,
  type TerminalSize,
} from '../screen-layout.js';
import { DEFAULT_LAYOUT } from './default-layout.js';
import { screenBoxes, type ScreenBoxes } from './screen-boxes.js';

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

function defaultDashboard(ratio?: SplitRatio): UiLayout {
  return withDashboard(column(LIST, DETAIL, { ratio }));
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

/** What T-067 will draw: the list, the detail and the divider between them. */
function dashboardParts(layout: UiLayout, size: TerminalSize): (Box | undefined)[] {
  const boxes = dashboardBoxes(layout, size);

  return [boxOf(boxes, 'task-list'), boxOf(boxes, 'task-detail'), ...boxes.dividers.map(divider => divider.box)];
}

function todaysDashboardParts(size: TerminalSize, ratio?: SplitRatio): (Box | undefined)[] {
  const layout = dashboardLayout(size, { ratio, runningLines: 0 });
  const divider = dashboardDivider(layout);

  return [layout.list, layout.detail, ...(divider === undefined ? [] : [divider])];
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
  it("matches today's dashboard at every size", () => {
    const columns = Array.from({ length: 181 }, (_, index) => 80 + index);
    const rows = Array.from({ length: 37 }, (_, index) => 24 + index);
    const sizes = columns.flatMap(width => rows.map(height => ({ columns: width, rows: height })));

    const different = sizes.filter(
      size => JSON.stringify(dashboardParts(DEFAULT_LAYOUT, size)) !== JSON.stringify(todaysDashboardParts(size))
    );

    expect(different).toEqual([]);
  });

  it.each([80, 119, 120, 200])('names its divider at %i columns', columns => {
    const boxes = dashboardBoxes(DEFAULT_LAYOUT, { columns, rows: 40 });

    expect(boxes.dividers.map(divider => divider.split)).toEqual(['dashboard']);
  });

  it.each([0.1, 0.3, 0.5, 0.95].flatMap(ratio => [80, 120, 160, 200].map(columns => ({ ratio, columns }))))(
    "matches today's dashboard with a ratio of $ratio at $columns columns",
    ({ ratio, columns }) => {
      const size = { columns, rows: 40 };

      expect(dashboardParts(defaultDashboard(ratio), size)).toEqual(todaysDashboardParts(size, ratio));
    }
  );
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
    "gives the task view the area of today's panel at $rows rows, header $headerRows",
    ({ rows, headerRows }) => {
      const size = { columns: 100, rows };
      const layout = { ...DEFAULT_LAYOUT, taskView: pane('chat') };

      const boxes = screenBoxes({ layout, screen: 'taskView', size, headerRows });

      const today = taskViewPaneBoxes(taskViewLayout({ ...size, headerRows, fileNames: [] }));
      expect(boxOf(boxes, 'chat')).toEqual(today.panel);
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
      { split: 'dashboard', direction: 'column', tab: undefined, box: { x: 0, y: 18, width: 80, height: 2 } },
    ]);
  });

  it('has no divider when one of the panes is empty', () => {
    const boxes = dashboardBoxes(withDashboard(column(LIST, DETAIL)), { columns: 80, rows: 4 });

    expect(boxes.panes.map(found => found.box.height)).toEqual([0, 1]);
    expect(boxes.dividers).toEqual([]);
  });
});
