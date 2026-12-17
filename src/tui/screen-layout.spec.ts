import { describe, expect, it } from 'vitest';

import {
  chatInputWidth,
  DASHBOARD_CHROME_ROWS,
  DASHBOARD_DETAIL_MIN_ROWS,
  DASHBOARD_LIST_MIN_ROWS,
  DASHBOARD_STACK_MIN_ROWS,
  dashboardBodyRows,
  dashboardDivider,
  dashboardLayout,
  filesDiffWidth,
  type FilesTabRows,
  helpLayout,
  inputTextRows,
  listWindow,
  listWindowStart,
  nudgeSplit,
  overlayTextRows,
  panelTop,
  ratioForFirst,
  splitSizes,
  type SplitSpec,
  taskPanelRows,
  taskViewLayout,
  type TaskViewLayout,
  taskViewPaneBoxes,
  viewportFor,
} from './screen-layout.js';

const PANEL_TOP = panelTop(3);

function viewLayout(size: { columns: number; rows: number }): TaskViewLayout {
  return taskViewLayout({ ...size, headerRows: 3, fileNames: ['brief.md', 'plan.md'] });
}

describe('dashboardBodyRows', () => {
  it.each([
    { rows: 40, expected: 37 },
    { rows: 3, expected: 0 },
    { rows: 0, expected: 0 },
  ])('is $expected in a terminal of $rows rows', ({ rows, expected }) => {
    expect(dashboardBodyRows(rows)).toBe(expected);
  });
});

describe('taskPanelRows', () => {
  it.each([
    { rows: 40, headerRows: 3, expected: 33 },
    { rows: 40, headerRows: 2, expected: 34 },
    { rows: 12, headerRows: 3, expected: 5 },
    { rows: 11, headerRows: 3, expected: 5 },
    { rows: 0, headerRows: 3, expected: 5 },
  ] as const)('is $expected in a terminal of $rows rows, header $headerRows', ({ rows, headerRows, expected }) => {
    expect(taskPanelRows(rows, headerRows)).toBe(expected);
  });
});

describe('dashboardLayout', () => {
  it.each([
    { columns: 80, rows: 24 },
    { columns: 120, rows: 40 },
    { columns: 200, rows: 60 },
  ])('stacks the list above the detail at full width at $columns x $rows', ({ columns, rows }) => {
    const layout = dashboardLayout({ columns, rows });

    expect(layout.arrangement).toBe('stacked');
    expect(layout.list).toMatchObject({ x: 0, y: 0, width: columns });
    expect(layout.detail).toMatchObject({ x: 0, y: layout.list.height, width: columns });
    expect(layout.list.height + layout.detail.height).toBe(rows - DASHBOARD_CHROME_ROWS);
    expect(layout.listRows).toBe(layout.list.height - 3);
    expect(layout.listWidth).toBe(columns - 4);
    expect(layout.detailWidth).toBe(columns - 4);
    expect(layout.detailRows).toBe(layout.detail.height - 2);
  });

  it.each([
    { name: 'two fifths of the body', runningLines: 0, list: 15 },
    { name: 'the running tasks when they need more', runningLines: 18, list: 21 },
    { name: 'no row of the detail minimum', runningLines: 50, list: 37 - DASHBOARD_DETAIL_MIN_ROWS },
  ])('gives the list $name', ({ runningLines, list }) => {
    const layout = dashboardLayout({ columns: 120, rows: 40 }, { ratio: undefined, runningLines });

    expect(layout.list.height).toBe(list);
    expect(layout.detail.height).toBe(37 - list);
  });

  it.each([
    { name: 'follows the ratio', ratio: 0.5, runningLines: 0, list: 19 },
    { name: 'keeps the list minimum', ratio: 0.01, runningLines: 0, list: DASHBOARD_LIST_MIN_ROWS },
    { name: 'keeps the running tasks in the list', ratio: 0.01, runningLines: 6, list: 9 },
    { name: 'keeps the detail minimum', ratio: 0.95, runningLines: 0, list: 37 - DASHBOARD_DETAIL_MIN_ROWS },
  ])('$name at a ratio of $ratio', ({ ratio, runningLines, list }) => {
    expect(dashboardLayout({ columns: 120, rows: 40 }, { ratio, runningLines }).list.height).toBe(list);
  });

  it.each([0, 3, 8, DASHBOARD_STACK_MIN_ROWS - 1])('shows only the list at %i rows', rows => {
    const layout = dashboardLayout({ columns: 120, rows }, { ratio: 0.5, runningLines: 2 });
    const height = Math.max(rows - DASHBOARD_CHROME_ROWS, 0);

    expect(layout.arrangement).toBe('list-only');
    expect(layout.list).toEqual({ x: 0, y: 0, width: 120, height });
    expect(layout.detail).toEqual({ x: 0, y: height, width: 120, height: 0 });
    expect(layout.detailRows).toBe(0);
  });
});

describe('splitSizes', () => {
  const spec: SplitSpec = { minFirst: 30, minSecond: 40, defaultFirst: total => Math.round(total / 4) };

  it('turns a ratio into two sizes that fill the total', () => {
    expect(splitSizes(160, 0.5, spec)).toEqual({ first: 80, second: 80 });
  });

  it('uses the default first size when the ratio is undefined', () => {
    expect(splitSizes(160, undefined, spec)).toEqual({ first: 40, second: 120 });
  });

  it.each([
    { name: 'a small ratio keeps the first minimum', ratio: 0.1, expected: { first: 30, second: 130 } },
    { name: 'a large ratio keeps the second minimum', ratio: 0.9, expected: { first: 120, second: 40 } },
  ])('$name', ({ ratio, expected }) => {
    expect(splitSizes(160, ratio, spec)).toEqual(expected);
  });

  it('gives the first child its minimum when the total cannot hold both minimums', () => {
    expect(splitSizes(60, 0.5, spec)).toEqual({ first: 30, second: 30 });
  });

  it('turns a first size into a clamped ratio', () => {
    expect(ratioForFirst(160, 80, spec)).toBe(0.5);
    expect(ratioForFirst(160, 10, spec)).toBe(30 / 160);
    expect(ratioForFirst(160, 150, spec)).toBe(120 / 160);
  });

  it('nudges the divider by a delta from the current sizes', () => {
    expect(splitSizes(160, nudgeSplit({ total: 160, ratio: undefined, delta: 4 }, spec), spec).first).toBe(44);

    expect(splitSizes(160, nudgeSplit({ total: 160, ratio: 0.5, delta: -4 }, spec), spec).first).toBe(76);

    expect(nudgeSplit({ total: 160, ratio: 30 / 160, delta: -4 }, spec)).toBe(30 / 160);
  });
});

describe('dashboardDivider', () => {
  it('is the two border rows where the list meets the detail', () => {
    const layout = dashboardLayout({ columns: 120, rows: 40 });

    expect(dashboardDivider(layout)).toEqual({ x: 0, y: 14, width: 120, height: 2 });
  });

  it('is undefined when only the list shows', () => {
    expect(dashboardDivider(dashboardLayout({ columns: 120, rows: 23 }))).toBeUndefined();
  });
});

describe('taskViewLayout', () => {
  it('sizes text panes and the chat history from the panel', () => {
    const layout = viewLayout({ columns: 100, rows: 40 });

    expect(layout).toMatchObject({ columns: 100, panelRows: 33, textWidth: 96, textViewport: 30, chatViewport: 28 });
    expect(viewLayout({ columns: 100, rows: 8 }).panelRows).toBe(5);
  });

  it('gives the row of an absent note to the panel', () => {
    const layout = taskViewLayout({ columns: 100, rows: 40, headerRows: 2, fileNames: [] });

    expect(layout.panelRows).toBe(34);
    expect(taskViewPaneBoxes(layout).panel).toEqual({ x: 0, y: 4, width: 100, height: 34 });
    expect(layout.files.list).toMatchObject({ y: 4, height: 34 });
  });

  it('fits the Context list to the longest name within 16 columns and a third of the width', () => {
    const context = (fileNames: string[], columns: number) =>
      taskViewLayout({ rows: 40, columns, headerRows: 3, fileNames }).context;

    expect(context(['a.md'], 100)).toEqual({ listOuter: 16, listRows: 30, readerWidth: 80, readerViewport: 29 });
    expect(context(['a-rather-long-file-name.md'], 120).listOuter).toBe(32);
    expect(context(['a-very-very-very-long-file-name.md'], 90).listOuter).toBe(30);
  });
});

describe('taskViewPaneBoxes', () => {
  it('places the panel, the Chat input inside it and the Context panes side by side under the tab strip', () => {
    const layout = viewLayout({ columns: 100, rows: 40 });

    const boxes = taskViewPaneBoxes(layout);

    expect(boxes.panel).toEqual({ x: 0, y: PANEL_TOP, width: 100, height: layout.panelRows });
    expect(boxes.chatInput).toEqual({ x: 2, y: PANEL_TOP + 1 + layout.chatViewport, width: 96, height: 3 });

    expect(boxes.contextList).toEqual({
      x: 0,
      y: PANEL_TOP,
      width: layout.context.listOuter,
      height: layout.panelRows,
    });

    expect(boxes.contextReader).toEqual({
      x: layout.context.listOuter,
      y: PANEL_TOP,
      width: 100 - layout.context.listOuter,
      height: layout.panelRows,
    });
  });

  it('ends the Chat input on the row above the panel bottom border', () => {
    const layout = viewLayout({ columns: 80, rows: 24 });

    const { panel, chatInput } = taskViewPaneBoxes(layout);

    expect(chatInput.y + chatInput.height).toBe(panel.y + panel.height - 1);
  });
});

describe('viewportFor', () => {
  it.each([
    { tab: 'chat', expected: 28 },
    { tab: 'brief', expected: 30 },
    { tab: 'log', expected: 30 },
    { tab: 'context', expected: 29 },
    { tab: 'overview', expected: 0 },
  ] as const)('$tab shows $expected lines', ({ tab, expected }) => {
    expect(viewportFor(tab, viewLayout({ columns: 100, rows: 40 }))).toBe(expected);
  });
});

describe('listWindowStart', () => {
  it.each([
    { selected: 0, count: 30, rows: 10, expected: 0 },
    { selected: 9, count: 30, rows: 10, expected: 0 },
    { selected: 10, count: 30, rows: 10, expected: 1 },
    { selected: 29, count: 30, rows: 10, expected: 20 },
    { selected: 3, count: 5, rows: 10, expected: 0 },
    { selected: 3, count: 5, rows: 0, expected: 0 },
  ])('selected $selected of $count in $rows rows starts at $expected', ({ selected, count, rows, expected }) => {
    expect(listWindowStart(selected, count, rows)).toBe(expected);
  });
});

describe('listWindow', () => {
  const ITEMS = ['a', 'b', 'c', 'd'];

  it.each([
    { selected: 'a', rows: 2, expected: ['a', 'b'] },
    { selected: 'c', rows: 2, expected: ['b', 'c'] },
    { selected: 'd', rows: 9, expected: ITEMS },
    { selected: 'missing', rows: 2, expected: ['a', 'b'] },
    { selected: 'd', rows: 0, expected: [] },
    { selected: 'd', rows: -1, expected: [] },
  ])('shows $expected for $selected in $rows rows', ({ selected, rows, expected }) => {
    expect(listWindow(ITEMS, item => item === selected, rows)).toEqual(expected);
  });
});

describe('helpLayout', () => {
  it.each([
    { columns: 80, rows: 24 },
    { columns: 120, rows: 40 },
    { columns: 200, rows: 60 },
  ])('fills $columns x $rows above the status row and footer', ({ columns, rows }) => {
    expect(helpLayout({ columns, rows })).toEqual({
      box: { x: 0, y: 0, width: columns, height: rows - 2 },
      viewport: rows - 4,
      width: columns - 4,
    });
  });
});

describe('the Files tab', () => {
  function filesAt(size: { columns: number; rows: number }, filesTab?: FilesTabRows) {
    const layout = taskViewLayout({
      ...size,
      headerRows: 3,
      fileNames: [],
      filesTab,
    });

    return { layout, files: layout.files };
  }

  it('puts the diff beside the list from 100 columns and under it below', () => {
    const wide = filesAt({ columns: 100, rows: 40 }).files;
    const narrow = filesAt({ columns: 99, rows: 40 }).files;

    expect(wide.arrangement).toBe('side-by-side');
    expect(wide.list).toEqual({ x: 0, y: PANEL_TOP, width: 33, height: 33 });
    expect(wide.diff).toEqual({ x: 33, y: PANEL_TOP, width: 67, height: 33 });
    expect(narrow.arrangement).toBe('stacked');
    expect(narrow.list).toEqual({ x: 0, y: PANEL_TOP, width: 99, height: 9 });
    expect(narrow.diff).toEqual({ x: 0, y: PANEL_TOP + 9, width: 99, height: 24 });
  });

  it('stops widening the list at 48 columns', () => {
    expect(filesAt({ columns: 200, rows: 40 }).files.list.width).toBe(48);
  });

  it('shows two files and eight diff rows at 80 x 24, four with the input open', () => {
    const closed = filesAt({ columns: 80, rows: 24 });
    const open = filesAt({ columns: 80, rows: 24 }, { inputOpen: true, statusRows: 1 });

    expect(closed.files).toMatchObject({ listRows: 2, diffViewport: 8, diffViewportUnderInput: 4 });
    expect(viewportFor('files', closed.layout)).toBe(8);
    expect(viewportFor('files', open.layout)).toBe(4);
    expect(open.files.input).toEqual({ x: 0, y: PANEL_TOP + 13, width: 80, height: 4 });
  });

  it('gives the rows of a wrapped error to the status, out of the diff', () => {
    const { files } = filesAt({ columns: 120, rows: 40 }, { inputOpen: true, statusRows: 3 });

    expect(files.input).toEqual({ x: 40, y: PANEL_TOP + 29, width: 80, height: 4 });
    expect(files.diffViewport).toBe(29 - 3 - 3);
    expect(files.diffWidth).toBe(filesDiffWidth(120));
  });
});

describe('overlayTextRows', () => {
  it('gives every row under the heading to the text when it fits and one row to the position line when it does not', () => {
    expect(overlayTextRows({ viewport: 9 }, 8)).toBe(8);
    expect(overlayTextRows({ viewport: 9 }, 9)).toBe(7);
  });

  it('gives no rows when there is room for the heading only', () => {
    expect(overlayTextRows({ viewport: 1 }, 3)).toBe(0);
    expect(overlayTextRows({ viewport: 0 }, 0)).toBe(0);
  });
});

describe('inputTextRows', () => {
  it.each([
    { name: 'one row per draft row', draftRows: 5, paneRows: 40, spareRows: 40, expected: 5 },
    { name: 'one row for an empty draft', draftRows: 0, paneRows: 40, spareRows: 40, expected: 1 },
    { name: 'eight rows at most', draftRows: 30, paneRows: 40, spareRows: 40, expected: 8 },
    { name: 'at most half of the pane', draftRows: 30, paneRows: 9, spareRows: 9, expected: 4 },
    { name: 'no row the pane needs', draftRows: 30, paneRows: 16, spareRows: 3, expected: 3 },
    { name: 'one row when the pane has none to spare', draftRows: 30, paneRows: 1, spareRows: -2, expected: 1 },
  ])('gives $name', ({ draftRows, paneRows, spareRows, expected }) => {
    expect(inputTextRows({ draftRows, paneRows, spareRows })).toBe(expected);
  });
});

describe('taskViewLayout under a tall draft', () => {
  function tallLayout(size: { columns: number; rows: number }, draftRows: number, statusRows = 1): TaskViewLayout {
    return taskViewLayout({
      ...size,
      fileNames: [],
      headerRows: 3,
      filesTab: { inputOpen: true, statusRows },
      inputRows: { chat: draftRows, files: draftRows },
    });
  }

  it.each([
    { columns: 80, rows: 15, draftRows: 1, chat: 1, files: 1 },
    { columns: 80, rows: 15, draftRows: 5, chat: 3, files: 1 },
    { columns: 80, rows: 15, draftRows: 30, chat: 3, files: 1 },
    { columns: 80, rows: 24, draftRows: 5, chat: 5, files: 4 },
    { columns: 80, rows: 24, draftRows: 8, chat: 8, files: 4 },
    { columns: 80, rows: 24, draftRows: 30, chat: 8, files: 4 },
    { columns: 120, rows: 40, draftRows: 5, chat: 5, files: 5 },
    { columns: 120, rows: 40, draftRows: 8, chat: 8, files: 8 },
    { columns: 120, rows: 40, draftRows: 30, chat: 8, files: 8 },
  ])('gives $draftRows rows $chat in Chat and $files in Files at $columns x $rows', expected => {
    const { draftRows, chat, files, ...size } = expected;
    const layout = tallLayout(size, draftRows);

    expect(layout.chatInputRows).toBe(chat + 2);
    expect(layout.files.input?.height).toBe(files + 3);
    expect(taskViewPaneBoxes(layout).chatInput.height).toBe(layout.chatInputRows);
  });

  it.each([
    { columns: 80, rows: 24, history: 5, diff: 1 },
    { columns: 120, rows: 40, history: 21, diff: 18 },
  ])('leaves $history history rows and $diff diff rows at $columns x $rows', ({ history, diff, ...size }) => {
    const layout = tallLayout(size, 30);

    expect(layout.chatViewport).toBe(history);
    expect(layout.files.diffViewport).toBe(diff);
    expect(layout.files.diffViewportUnderInput).toBe(diff);
  });

  it('keeps both inputs inside the panel', () => {
    const layout = tallLayout({ columns: 80, rows: 24 }, 30);
    const { panel, chatInput } = taskViewPaneBoxes(layout);
    const { input } = layout.files;

    expect(chatInput.y + chatInput.height).toBe(panel.y + panel.height - 1);
    expect((input?.y ?? 0) + (input?.height ?? 0)).toBe(panel.y + panel.height);
  });

  it('takes the rows of a wrapped error from the Files input before the last diff row', () => {
    const { files } = tallLayout({ columns: 80, rows: 24 }, 4, 3);

    expect(files.input?.height).toBe(2 + 3);
    expect(files.diffViewport).toBe(1);
  });

  it('lays one-row drafts out as no drafts', () => {
    const size = { columns: 80, rows: 24 };
    const input = { ...size, headerRows: 3 as const, fileNames: [] };

    expect(taskViewLayout({ ...input, inputRows: { chat: 1, files: 1 } })).toEqual(taskViewLayout(input));
  });
});

describe('chatInputWidth', () => {
  it('is the text width of the Chat input box', () => {
    const { chatInput } = taskViewPaneBoxes(viewLayout({ columns: 80, rows: 24 }));

    expect(chatInputWidth(80)).toBe(chatInput.width - 4);
  });
});
