import { describe, expect, it } from 'vitest';

import type { LayoutNode, UiLayout } from '../layout/layout-schema.js';

import { column, pane, row } from '../../testing/layout-trees.js';
import { DEFAULT_LAYOUT } from '../layout/default-layout.js';
import {
  DASHBOARD_CHROME_ROWS,
  DASHBOARD_DETAIL_MIN_ROWS,
  DASHBOARD_LIST_MIN_ROWS,
  DASHBOARD_STACK_MIN_ROWS,
} from '../screen-layout.js';
import { dashboardLayout, dividerEdge } from './dashboard-layout.js';

const LIST = pane('task-list');
const DETAIL = pane('task-detail');

function dashboardOf(dashboard: LayoutNode): UiLayout {
  return { ...DEFAULT_LAYOUT, dashboard };
}

describe('dashboardLayout', () => {
  it.each([
    { columns: 80, rows: 24 },
    { columns: 120, rows: 40 },
    { columns: 200, rows: 60 },
  ])('stacks the list above the detail at full width at $columns x $rows', ({ columns, rows }) => {
    const layout = dashboardLayout({ columns, rows });

    expect(layout.arrangement).toBe('column');
    expect(layout.list).toMatchObject({ x: 0, y: 0, width: columns });
    expect(layout.detail).toMatchObject({ x: 0, y: layout.list.height, width: columns });
    expect(layout.list.height + layout.detail.height).toBe(rows - DASHBOARD_CHROME_ROWS);
    expect(layout.listRows).toBe(layout.list.height - 3);
    expect(layout.listWidth).toBe(columns - 4);
    expect(layout.detailWidth).toBe(columns - 4);
    expect(layout.detailRows).toBe(layout.detail.height - 2);
  });

  it.each([
    { name: 'two fifths of the body', runningLines: 0, list: 14 },
    { name: 'the running tasks when they need more', runningLines: 18, list: 21 },
    { name: 'no row of the detail minimum', runningLines: 50, list: 36 - DASHBOARD_DETAIL_MIN_ROWS },
  ])('gives the list $name', ({ runningLines, list }) => {
    const layout = dashboardLayout({ columns: 120, rows: 40 }, { runningLines });

    expect(layout.list.height).toBe(list);
    expect(layout.detail.height).toBe(36 - list);
  });

  it.each([
    { name: 'follows the ratio', ratio: 0.5, runningLines: 0, list: 18 },
    { name: 'keeps the list minimum', ratio: 0.01, runningLines: 0, list: DASHBOARD_LIST_MIN_ROWS },
    { name: 'keeps the running tasks in the list', ratio: 0.01, runningLines: 6, list: 9 },
    { name: 'keeps the detail minimum', ratio: 0.95, runningLines: 0, list: 36 - DASHBOARD_DETAIL_MIN_ROWS },
  ])('$name at a ratio of $ratio', ({ ratio, runningLines, list }) => {
    const layout = dashboardOf(column(LIST, DETAIL, { ratio }));

    expect(dashboardLayout({ columns: 120, rows: 40 }, { layout, runningLines }).list.height).toBe(list);
  });

  it.each([0, 3, 8, DASHBOARD_STACK_MIN_ROWS - 1])('shows only the list at %i rows', rows => {
    const tree = dashboardOf(column(LIST, DETAIL, { ratio: 0.5 }));
    const layout = dashboardLayout({ columns: 120, rows }, { layout: tree, runningLines: 2 });
    const height = Math.max(rows - DASHBOARD_CHROME_ROWS, 0);

    expect(layout.arrangement).toBe('list-only');
    expect(layout.list).toEqual({ x: 0, y: 0, width: 120, height });
    expect(layout.detail).toEqual({ x: 0, y: height, width: 120, height: 0 });
    expect(layout.detailRows).toBe(0);
    expect(layout.divider).toBeUndefined();
  });

  it('puts the divider on the two border rows where the list meets the detail', () => {
    const { divider } = dashboardLayout({ columns: 120, rows: 40 });

    expect(divider?.box).toEqual({ x: 0, y: 13, width: 120, height: 2 });
  });

  it.each([
    {
      name: 'a row',
      dashboard: row(LIST, DETAIL),
      expected: {
        arrangement: 'row',
        listFirst: true,
        list: { x: 0, y: 0, width: 72, height: 36 },
        detail: { x: 72, y: 0, width: 88, height: 36 },
        listRows: 33,
        listWidth: 68,
        detailWidth: 84,
        detailRows: 34,
      },
    },
    {
      name: 'a swapped row',
      dashboard: row(DETAIL, LIST),
      expected: {
        arrangement: 'row',
        listFirst: false,
        list: { x: 88, y: 0, width: 72, height: 36 },
        detail: { x: 0, y: 0, width: 88, height: 36 },
        listRows: 33,
        listWidth: 68,
        detailWidth: 84,
        detailRows: 34,
      },
    },
    {
      name: 'a swapped column',
      dashboard: column(DETAIL, LIST),
      expected: {
        arrangement: 'column',
        listFirst: false,
        list: { x: 0, y: 22, width: 160, height: 14 },
        detail: { x: 0, y: 0, width: 160, height: 22 },
        listRows: 11,
        listWidth: 156,
        detailWidth: 156,
        detailRows: 20,
      },
    },
  ])('takes its boxes from the tree: $name', ({ dashboard, expected }) => {
    const layout = dashboardLayout({ columns: 160, rows: 40 }, { layout: dashboardOf(dashboard) });

    expect(layout).toMatchObject({ ...expected, columns: 160 });
  });

  it.each([
    { dashboard: column(LIST, DETAIL), columns: 160, rows: 23, arrangement: 'list-only', rowsForDetail: 24 },
    { dashboard: row(DETAIL, LIST), columns: 160, rows: 13, arrangement: 'list-only', rowsForDetail: 14 },
    { dashboard: row(DETAIL, LIST), columns: 160, rows: 14, arrangement: 'row', rowsForDetail: 14 },
    { dashboard: row(DETAIL, LIST), columns: 69, rows: 23, arrangement: 'list-only', rowsForDetail: 24 },
  ])(
    'shows only the list when the detail does not fit: $dashboard.direction at $columns x $rows is $arrangement',
    ({ dashboard, columns, rows, arrangement, rowsForDetail }) => {
      const layout = dashboardLayout({ columns, rows }, { layout: dashboardOf(dashboard) });

      expect(layout).toMatchObject({ arrangement, rowsForDetail });
    }
  );

  it('takes reserved rows from the detail and not from the check that it fits', () => {
    const layout = dashboardLayout({ columns: 80, rows: 24 }, { reservedRows: 1 });

    expect(layout).toMatchObject({ arrangement: 'column', rowsForDetail: 24 });
    expect(layout.list.height).toBe(8);
    expect(layout.detail).toMatchObject({ y: 8, height: 11 });
  });

  it('takes reserved rows from the list when only the list shows', () => {
    const layout = dashboardLayout({ columns: 80, rows: 23 }, { reservedRows: 1 });

    expect(layout.arrangement).toBe('list-only');
    expect(layout.list.height).toBe(18);
    expect(layout.detail.height).toBe(0);
  });

  it('has no divider for a row too narrow for both panes', () => {
    const layout = dashboardLayout({ columns: 69, rows: 40 }, { layout: dashboardOf(row(LIST, DETAIL)) });

    expect(layout).toMatchObject({ arrangement: 'column', divider: undefined });
  });
});

describe('dividerEdge', () => {
  it.each([
    { arrangement: 'column', listFirst: true, list: 'bottom', detail: 'top' },
    { arrangement: 'column', listFirst: false, list: 'top', detail: 'bottom' },
    { arrangement: 'row', listFirst: true, list: 'right', detail: 'left' },
    { arrangement: 'row', listFirst: false, list: 'left', detail: 'right' },
  ] as const)(
    'is $list of the list and $detail of the detail: $arrangement, list first $listFirst',
    ({ list, detail, ...layout }) => {
      expect(dividerEdge(layout, 'list')).toBe(list);
      expect(dividerEdge(layout, 'detail')).toBe(detail);
    }
  );
});
