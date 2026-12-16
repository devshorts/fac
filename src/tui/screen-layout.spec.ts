import { describe, expect, it } from 'vitest';

import {
  type Box,
  DASHBOARD_SPLIT,
  dashboardDivider,
  dashboardLayout,
  filesDiffWidth,
  type FilesTabRows,
  helpLayout,
  listWindow,
  listWindowStart,
  nudgeSplit,
  overviewArtifactsWidth,
  overviewCardBoxes,
  PANEL_TOP,
  ratioForLeft,
  SPLIT_STEP_COLUMNS,
  splitWidths,
  taskViewLayout,
  type TaskViewLayout,
  taskViewPaneBoxes,
  type VerticalSplitSpec,
  viewportFor,
} from './screen-layout.js';

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function area(box: Box): number {
  return box.width * box.height;
}

function viewLayout(
  size: { columns: number; rows: number },
  options: { decisionCount?: number; notice?: boolean } = {}
): TaskViewLayout {
  const { decisionCount = 0, notice = false } = options;

  return taskViewLayout({ ...size, fileNames: ['brief.md', 'plan.md'], decisionCount, artifactRows: 2, notice });
}

function overviewCardRows(layout: TaskViewLayout): number {
  const { overview } = layout;
  const cards = [overview.briefBody, overview.decisionsBody, overview.liveChatBody];
  const stackedArtifacts = overview.arrangement === 'stacked' ? [overview.artifactsBody] : [];

  return [...cards, ...stackedArtifacts].reduce((sum, body) => sum + body + 3, 0);
}

describe('dashboardLayout', () => {
  it.each([
    { columns: 80, rows: 24, arrangement: 'stacked', detailWidth: 80 },
    { columns: 120, rows: 40, arrangement: 'split', detailWidth: 66 },
    { columns: 200, rows: 60, arrangement: 'split', detailWidth: 120 },
  ])('$columns x $rows is $arrangement', ({ columns, rows, arrangement, detailWidth }) => {
    const layout = dashboardLayout({ columns, rows });

    expect(layout.arrangement).toBe(arrangement);
    expect(layout.detail.width).toBe(detailWidth);
    expect(overlaps(layout.list, layout.detail)).toBe(false);
    expect(area(layout.list) + area(layout.detail)).toBe(columns * (rows - 2));
    expect(layout.listRows).toBe(layout.list.height - 3);
    expect(layout.listWidth).toBe(layout.list.width - 4);
    expect(layout.detailWidth).toBe(layout.detail.width - 4);
    expect(layout.detailRows).toBe(layout.detail.height - 2);
  });

  it('gives a stacked detail its fields plus borders, at most half the body', () => {
    expect(dashboardLayout({ columns: 80, rows: 40 }).detail.height).toBe(14);
    expect(dashboardLayout({ columns: 80, rows: 24 }).detail.height).toBe(11);
  });
});

describe('splitWidths', () => {
  const spec: VerticalSplitSpec = { minLeft: 30, minRight: 40, defaultLeft: columns => Math.round(columns / 4) };

  it('turns a ratio into left and right widths that fill the columns', () => {
    expect(splitWidths(160, 0.5, spec)).toEqual({ left: 80, right: 80 });
  });

  it('uses the default left width when the ratio is undefined', () => {
    expect(splitWidths(160, undefined, spec)).toEqual({ left: 40, right: 120 });
  });

  it.each([
    { name: 'a small ratio keeps the left minimum', ratio: 0.1, expected: { left: 30, right: 130 } },
    { name: 'a large ratio keeps the right minimum', ratio: 0.9, expected: { left: 120, right: 40 } },
  ])('$name', ({ ratio, expected }) => {
    expect(splitWidths(160, ratio, spec)).toEqual(expected);
  });

  it('gives the left side its minimum when the columns cannot hold both minimums', () => {
    expect(splitWidths(60, 0.5, spec)).toEqual({ left: 30, right: 30 });
  });

  it('turns a left width into a clamped ratio', () => {
    expect(ratioForLeft(160, 80, spec)).toBe(0.5);
    expect(ratioForLeft(160, 10, spec)).toBe(30 / 160);
    expect(ratioForLeft(160, 150, spec)).toBe(120 / 160);
  });

  it('nudges the divider by a column step from the current widths', () => {
    expect(
      splitWidths(160, nudgeSplit({ columns: 160, ratio: undefined, deltaColumns: SPLIT_STEP_COLUMNS }, spec), spec)
        .left
    ).toBe(44);

    expect(
      splitWidths(160, nudgeSplit({ columns: 160, ratio: 0.5, deltaColumns: -SPLIT_STEP_COLUMNS }, spec), spec).left
    ).toBe(76);

    expect(nudgeSplit({ columns: 160, ratio: 30 / 160, deltaColumns: -SPLIT_STEP_COLUMNS }, spec)).toBe(30 / 160);
  });
});

describe('dashboardLayout with a split ratio', () => {
  it.each(Array.from({ length: 141 }, (_, index) => 120 + index))(
    'an undefined ratio at %i columns matches the default',
    columns => {
      expect(dashboardLayout({ columns, rows: 40 }, undefined)).toEqual(dashboardLayout({ columns, rows: 40 }));
    }
  );

  it('keeps the ratio when the terminal widens', () => {
    expect(dashboardLayout({ columns: 160, rows: 40 }, 0.5).list.width).toBe(80);
    expect(dashboardLayout({ columns: 200, rows: 40 }, 0.5).list.width).toBe(100);
    expect(dashboardLayout({ columns: 200, rows: 40 }, 0.5).detail).toEqual({ x: 100, y: 0, width: 100, height: 38 });
  });

  it('clamps the list and detail to their minimums', () => {
    expect(dashboardLayout({ columns: 160, rows: 40 }, 0.1).list.width).toBe(DASHBOARD_SPLIT.minLeft);
    expect(dashboardLayout({ columns: 160, rows: 40 }, 0.95).detail.width).toBe(DASHBOARD_SPLIT.minRight);
  });

  it('ignores the ratio when stacked', () => {
    expect(dashboardLayout({ columns: 80, rows: 40 }, 0.3)).toEqual(dashboardLayout({ columns: 80, rows: 40 }));
  });
});

describe('dashboardDivider', () => {
  it('is the two border columns where the list meets the detail', () => {
    const layout = dashboardLayout({ columns: 160, rows: 40 }, 0.5);

    expect(dashboardDivider(layout)).toEqual({ x: 79, y: 0, width: 2, height: 38 });
  });

  it('is undefined when stacked', () => {
    expect(dashboardDivider(dashboardLayout({ columns: 80, rows: 40 }))).toBeUndefined();
  });
});

describe('taskViewLayout', () => {
  it.each([
    { columns: 80, rows: 24, arrangement: 'stacked', panelRows: 17 },
    { columns: 120, rows: 40, arrangement: 'side-by-side', panelRows: 33 },
    { columns: 200, rows: 60, arrangement: 'side-by-side', panelRows: 53 },
  ])(
    '$columns x $rows lays the Overview out $arrangement with cards filling the panel',
    ({ columns, rows, arrangement, panelRows }) => {
      const layout = viewLayout({ columns, rows });

      expect(layout.panelRows).toBe(panelRows);
      expect(layout.overview.arrangement).toBe(arrangement);
      expect(overviewCardRows(layout)).toBe(panelRows);
    }
  );

  it.each([
    { rows: 50, columns: 100, decisionCount: 0, brief: 7, artifacts: 7, decisions: 1, liveChat: 26 },
    { rows: 30, columns: 100, decisionCount: 3, brief: 7, artifacts: 7, decisions: 3, liveChat: 4 },
    { rows: 24, columns: 100, decisionCount: 9, brief: 2, artifacts: 2, decisions: 4, liveChat: 2 },
    { rows: 50, columns: 80, decisionCount: 0, brief: 5, artifacts: 2, decisions: 1, liveChat: 23 },
    { rows: 30, columns: 80, decisionCount: 3, brief: 3, artifacts: 2, decisions: 3, liveChat: 3 },
    { rows: 24, columns: 80, decisionCount: 9, brief: 1, artifacts: 2, decisions: 4, liveChat: 0 },
  ])(
    '$columns x $rows with $decisionCount decisions sizes the card bodies',
    ({ rows, columns, decisionCount, brief, artifacts, decisions, liveChat }) => {
      const { overview } = viewLayout({ columns, rows }, { decisionCount });

      expect([overview.briefBody, overview.artifactsBody, overview.decisionsBody, overview.liveChatBody]).toEqual([
        brief,
        artifacts,
        decisions,
        liveChat,
      ]);
    }
  );

  it('splits Brief and Artifacts 3:2 side by side and full width when stacked', () => {
    expect(viewLayout({ columns: 100, rows: 40 }).overview).toMatchObject({
      briefOuter: 60,
      artifactsOuter: 40,
      briefWidth: 56,
      artifactsWidth: 36,
      fullWidth: 96,
    });

    expect(viewLayout({ columns: 80, rows: 40 }).overview).toMatchObject({ briefOuter: 80, artifactsOuter: 80 });
  });

  it('sizes text panes and the chat history from the panel', () => {
    const layout = viewLayout({ columns: 100, rows: 40 });

    expect(layout).toMatchObject({ columns: 100, panelRows: 33, textWidth: 96, textViewport: 30, chatViewport: 28 });
    expect(viewLayout({ columns: 100, rows: 8 }).panelRows).toBe(5);
  });

  it('fits the Context list to the longest name within 16 columns and a third of the width', () => {
    const context = (fileNames: string[], columns: number) =>
      taskViewLayout({ rows: 40, columns, fileNames, decisionCount: 0, artifactRows: 1, notice: false }).context;

    expect(context(['a.md'], 100)).toEqual({ listOuter: 16, listRows: 30, readerWidth: 80, readerViewport: 29 });
    expect(context(['a-rather-long-file-name.md'], 120).listOuter).toBe(32);
    expect(context(['a-very-very-very-long-file-name.md'], 90).listOuter).toBe(30);
  });
});

describe('overviewArtifactsWidth', () => {
  it.each([80, 99, 100, 160])('matches the Artifacts card text width at %i columns', columns => {
    expect(overviewArtifactsWidth(columns)).toBe(viewLayout({ columns, rows: 40 }).overview.artifactsWidth);
  });
});

describe('overviewCardBoxes', () => {
  it('puts Brief and Artifacts on one row when side by side', () => {
    const boxes = overviewCardBoxes(viewLayout({ columns: 100, rows: 40 }));

    expect(boxes.brief).toEqual({ x: 0, y: PANEL_TOP, width: 60, height: 10 });
    expect(boxes.artifacts).toEqual({ x: 60, y: PANEL_TOP, width: 40, height: 10 });
    expect(boxes.decisions).toEqual({ x: 0, y: PANEL_TOP + 10, width: 100, height: 4 });
    expect(boxes.liveChat).toEqual({ x: 0, y: PANEL_TOP + 14, width: 100, height: 19 });
  });

  it('stacks the cards below 100 columns', () => {
    const boxes = overviewCardBoxes(viewLayout({ columns: 80, rows: 24 }));

    expect(boxes.brief).toEqual({ x: 0, y: PANEL_TOP, width: 80, height: 4 });
    expect(boxes.artifacts).toEqual({ x: 0, y: PANEL_TOP + 4, width: 80, height: 5 });
    expect(boxes.decisions.y).toBe(PANEL_TOP + 9);
    expect(boxes.liveChat.y).toBe(PANEL_TOP + 13);
  });

  it('moves every card down one row under the boards notice and keeps them inside the panel', () => {
    const plain = viewLayout({ columns: 100, rows: 40 });
    const noticed = viewLayout({ columns: 100, rows: 40 }, { notice: true });
    const boxes = overviewCardBoxes(noticed);

    expect(noticed.overview.noticeRows).toBe(1);
    expect(boxes.brief.y).toBe(PANEL_TOP + 1);
    expect(overviewCardRows(noticed)).toBe(overviewCardRows(plain) - 1);
    expect(boxes.liveChat.y + boxes.liveChat.height).toBe(PANEL_TOP + noticed.panelRows);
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
      fileNames: [],
      decisionCount: 0,
      artifactRows: 1,
      notice: false,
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
