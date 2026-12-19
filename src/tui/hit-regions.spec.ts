import { describe, expect, it } from 'vitest';

import type { TaskFold, TaskListEntry } from './dashboard/task-list-window.js';

import { taskView } from '../testing/fake-factory-app.js';
import { DEFAULT_TABS, pane as layoutPane, row } from '../testing/layout-trees.js';
import { requiredValue } from '../testing/required-value.js';
import { dashboardLayout } from './dashboard/dashboard-layout.js';
import {
  dashboardRegions,
  type HitRegion,
  type HitTarget,
  hitTest,
  linkRegions,
  type PaneRegionsInput,
  taskViewRegions,
  viewOfPane,
} from './hit-regions.js';
import { DEFAULT_LAYOUT } from './layout/default-layout.js';
import { overviewLayout, type OverviewLayout } from './overview-layout.js';
import { type Box, type HeaderRows, taskPanelBox, taskViewLayout, type TaskViewLayout } from './screen-layout.js';
import { type OverviewCard, perCard } from './task-view/overview-card-specs.js';
import { INITIAL_VIEW, type ViewState } from './task-view/task-view-state.js';
import { shownCards } from './task-view/task-view-tabs.js';
import { plainLine, span, type StyledLine } from './text/styled-text.js';

const LIST_ON_THE_RIGHT = row(layoutPane('task-detail'), layoutPane('task-list'));
const { node: CARDS } = requiredValue(shownCards(DEFAULT_TABS, INITIAL_VIEW), 'default cards');
const PR_URL = 'https://github.com/acme/app/pull/6';

function pane(name: Extract<HitTarget, { kind: 'pane' }>['pane'], row?: number): HitTarget {
  return { kind: 'pane', pane: name, row };
}

function layoutAt(
  columns: number,
  rows: number,
  fileNames: readonly string[] = ['brief.md', 'plan.md']
): TaskViewLayout {
  return taskViewLayout({ panel: taskPanelBox({ columns, rows }, 3), fileNames });
}

function overviewAt(
  { panel }: TaskViewLayout,
  { shown = 'stageTimes', compact = [] }: { shown?: OverviewCard; compact?: readonly OverviewCard[] } = {}
): OverviewLayout {
  return overviewLayout({
    node: CARDS,
    panel,
    notice: false,
    compact,
    wants: perCard(() => 3),
    shown,
  });
}

function regionsFor(
  state: Partial<ViewState>,
  options: {
    layout?: TaskViewLayout;
    headerRows?: HeaderRows;
    fileCount?: number;
    compact?: readonly OverviewCard[];
  } = {}
) {
  const contents = {
    'overview-links': {
      lines: [
        { spans: [span('PR      ', 'dim'), span('#6', 'cyan', { url: PR_URL })] },
        { spans: [span('        ', 'text'), span('/wrapped', 'code', { url: PR_URL })] },
        { spans: [span('design  ', 'dim'), span('design.md', 'code', { url: 'file:///t/design.md' })] },
      ],
      scroll: 0,
    },
    'overview-sentBack': { lines: [{ spans: [span('x.y', 'code', { url: 'https://x.y' })] }], scroll: 0 },
    'chat-history': {
      lines: [plainLine('first'), { spans: [span('see ', 'text'), span('x.y', 'code', { url: 'https://x.y' })] }],
      scroll: 1,
    },
  };

  const layout = options.layout ?? layoutAt(100, 40);
  const { tab, ...view } = { ...INITIAL_VIEW, ...state };
  const overview = overviewAt(layout, { shown: state.card, compact: options.compact });

  const paneInput = (): PaneRegionsInput => {
    switch (tab) {
      case 'overview':
        return { kind: 'cards', panel: layout.panel, overview, contents };
      case 'gate':
        return { kind: 'gate', layout, contents };
      case 'brief':
      case 'chat':
      case 'context':
      case 'files':
      case 'log':
      case 'timing':
        return { kind: 'view', view: tab, layout, state: view, contents };
    }
  };

  return taskViewRegions({
    tabs: DEFAULT_TABS,
    headerRows: options.headerRows ?? 3,
    fileCount: options.fileCount ?? 2,
    panes: [paneInput()],
    artifactUrls: [PR_URL],
  });
}

describe('hitTest', () => {
  const regions: HitRegion[] = [
    { x: 0, y: 0, width: 10, height: 10, target: pane('log-text') },
    {
      x: 2,
      y: 2,
      width: 3,
      height: 1,
      target: { kind: 'link', url: 'https://a.b', linkIndex: undefined, pane: 'log-text' },
    },
  ];

  it.each([
    { point: { x: 3, y: 2 }, expected: { kind: 'link', url: 'https://a.b', linkIndex: undefined, pane: 'log-text' } },
    { point: { x: 5, y: 2 }, expected: pane('log-text') },
    { point: { x: 9, y: 9 }, expected: pane('log-text') },
    { point: { x: 10, y: 0 }, expected: undefined },
  ])('($point.x, $point.y) hits the last region containing it', ({ point, expected }) => {
    expect(hitTest(regions, point)).toEqual(expected);
  });
});

describe('linkRegions', () => {
  it('maps each visible url span to its columns and row, after the scroll', () => {
    const lines: StyledLine[] = [
      { spans: [span('a ', 'text'), span('one', 'code', { url: 'https://one' })] },
      { spans: [span('abc ', 'text'), span('two', 'code', { url: 'https://two' }), span(' x', 'text')] },
      { spans: [span('three', 'code', { url: 'https://three' })] },
    ];

    const regions = linkRegions({ pane: 'log-text', lines, scroll: 1, origin: { x: 2, y: 6 }, height: 1 });

    expect(regions).toEqual([
      {
        x: 6,
        y: 6,
        width: 3,
        height: 1,
        target: { kind: 'link', url: 'https://two', linkIndex: undefined, pane: 'log-text' },
      },
    ]);
  });
});

describe('taskViewRegions', () => {
  it.each([
    { point: { x: 1, y: 3 }, expected: { kind: 'tab', tab: 0 } },
    { point: { x: 12, y: 3 }, expected: { kind: 'tab', tab: 1 } },
    { point: { x: 30, y: 3 }, expected: { kind: 'tab', tab: 3 } },
    { point: { x: 40, y: 3 }, expected: { kind: 'tab', tab: 4 } },
    { point: { x: 48, y: 3 }, expected: { kind: 'tab', tab: 5 } },
    { point: { x: 39, y: 3 }, expected: undefined },
  ])('maps tab label cells: ($point.x, 3)', ({ point, expected }) => {
    expect(hitTest(regionsFor({}), point)).toEqual(expected);
  });

  it.each([
    { point: { x: 5, y: 8 }, expected: pane('overview-stageTimes') },
    { point: { x: 70, y: 6 }, expected: pane('overview-now') },
    { point: { x: 70, y: 12 }, expected: pane('overview-changes') },
    { point: { x: 65, y: 19 }, expected: pane('overview-links') },
    { point: { x: 71, y: 19 }, expected: { kind: 'link', url: PR_URL, linkIndex: 0, pane: 'overview-links' } },
    { point: { x: 71, y: 20 }, expected: { kind: 'link', url: PR_URL, linkIndex: 0, pane: 'overview-links' } },
    {
      point: { x: 71, y: 21 },
      expected: { kind: 'link', url: 'file:///t/design.md', linkIndex: undefined, pane: 'overview-links' },
    },
    { point: { x: 70, y: 24 }, expected: pane('overview-decisions') },
    { point: { x: 70, y: 36 }, expected: pane('overview-brief') },
    {
      point: { x: 3, y: 34 },
      expected: { kind: 'link', url: 'https://x.y', linkIndex: undefined, pane: 'overview-sentBack' },
    },
    { point: { x: 5, y: 35 }, expected: pane('overview-sentBack') },
  ])('maps the two columns of Overview cards at 100x40: ($point.x, $point.y)', ({ point, expected }) => {
    expect(hitTest(regionsFor({ tab: 'overview' }), point)).toEqual(expected);
  });

  it('maps the one row of a compact card to that card', () => {
    const regions = regionsFor({ tab: 'overview' }, { compact: ['sentBack'] });

    expect(hitTest(regions, { x: 3, y: 36 })).toEqual(pane('overview-stageTimes'));
    expect(hitTest(regions, { x: 3, y: 37 })).toEqual(pane('overview-sentBack'));
    expect(hitTest(regions, { x: 3, y: 38 })).toBeUndefined();
  });

  it('moves the tabs and the panel up one row when the header has no note', () => {
    const layout = taskViewLayout({ panel: taskPanelBox({ columns: 100, rows: 40 }, 2), fileNames: [] });

    for (const tab of ['overview', 'chat', 'context', 'files', 'log', 'timing'] as const) {
      const regions = regionsFor({ tab }, { layout, headerRows: 2 });

      expect(hitTest(regions, { x: 1, y: 2 })).toEqual({ kind: 'tab', tab: 0 });
      expect(hitTest(regions, { x: 1, y: 3 })).toBeUndefined();
      expect(hitTest(regions, { x: 1, y: 4 })).toMatchObject({ kind: 'pane' });
    }
  });

  it('maps only the cards of the page shown at 80x24, and nothing on the line under them', () => {
    const regions = regionsFor({ tab: 'overview', card: 'links' }, { layout: layoutAt(80, 24) });
    const cards = regions.flatMap(({ target }) => (target.kind === 'pane' ? [target.pane] : []));

    expect(cards).toEqual(['overview-now', 'overview-changes', 'overview-links']);
    expect(hitTest(regions, { x: 70, y: 20 })).toEqual(pane('overview-links'));
    expect(hitTest(regions, { x: 70, y: 21 })).toBeUndefined();
  });

  it('maps the Files list lines to tree rows, the diff rows to hunks and the rest of each card to its pane', () => {
    const layout = taskViewLayout({
      panel: taskPanelBox({ columns: 120, rows: 40 }, 3),
      fileNames: [],
      filesTab: { inputOpen: true, statusRows: 1 },
    });

    const regions = taskViewRegions({
      tabs: DEFAULT_TABS,
      headerRows: 3,
      fileCount: 0,
      panes: [
        {
          kind: 'view',
          view: 'files',
          layout,
          state: INITIAL_VIEW,
          contents: { 'files-diff': { lines: Array.from({ length: 40 }, () => plainLine('x')), scroll: 4 } },
        },
      ],
      artifactUrls: [],
      changes: { listItems: [4, 5, 6], hunkRows: [0, 6, 20] },
    });

    expect(hitTest(regions, { x: 3, y: 6 })).toEqual(pane('files-list'));
    expect(hitTest(regions, { x: 3, y: 7 })).toEqual(pane('files-list', 4));
    expect(hitTest(regions, { x: 3, y: 8 })).toEqual(pane('files-list', 5));
    expect(hitTest(regions, { x: 3, y: 9 })).toEqual(pane('files-list', 6));
    expect(hitTest(regions, { x: 3, y: 10 })).toEqual(pane('files-list'));
    expect(hitTest(regions, { x: 60, y: 6 })).toEqual(pane('files-diff'));
    expect(hitTest(regions, { x: 60, y: 7 })).toEqual(pane('files-diff', 0));
    expect(hitTest(regions, { x: 60, y: 9 })).toEqual(pane('files-diff', 1));
    expect(hitTest(regions, { x: 60, y: 36 })).toEqual(pane('files-input'));
  });

  it('maps the Context list rows through the window start, and the reader', () => {
    const fileNames = Array.from({ length: 40 }, (_, index) => `f${index}.md`);
    const layout = layoutAt(100, 40, fileNames);
    const regions = regionsFor({ tab: 'context', file: 35 }, { layout, fileCount: 40 });

    expect(layout.context.listRows).toBe(30);
    expect(hitTest(regions, { x: 3, y: 7 })).toEqual(pane('context-list', 6));
    expect(hitTest(regions, { x: 3, y: 36 })).toEqual(pane('context-list', 35));
    expect(hitTest(regions, { x: 3, y: 5 })).toEqual(pane('context-list'));
    expect(hitTest(regions, { x: 50, y: 20 })).toEqual(pane('context-reader'));
  });

  it('maps Chat history, its links and the input box', () => {
    const regions = regionsFor({ tab: 'chat' });

    expect(hitTest(regions, { x: 10, y: 10 })).toEqual(pane('chat-history'));

    expect(hitTest(regions, { x: 6, y: 6 })).toEqual({
      kind: 'link',
      url: 'https://x.y',
      linkIndex: undefined,
      pane: 'chat-history',
    });

    expect(hitTest(regions, { x: 10, y: 6 + 28 + 1 })).toEqual(pane('chat-input'));
  });

  it('maps every row of a tall input', () => {
    const layout = taskViewLayout({
      panel: taskPanelBox({ columns: 120, rows: 40 }, 3),
      fileNames: [],
      filesTab: { inputOpen: true, statusRows: 1 },
      inputRows: { chat: 5, files: 5 },
    });

    const panesDown = (state: Partial<ViewState>) =>
      Array.from({ length: 40 }, (_, y) => hitTest(regionsFor(state, { layout }), { x: 60, y })).map(target =>
        target?.kind === 'pane' ? target.pane : undefined
      );

    const chat = panesDown({ tab: 'chat', focus: 'input' });
    const files = panesDown({ tab: 'files', focus: 'input' });

    expect(chat.filter(name => name === 'chat-input')).toHaveLength(7);
    expect(chat[chat.indexOf('chat-input') - 1]).toBe('chat-history');
    expect(files.filter(name => name === 'files-input')).toHaveLength(8);
    expect(files[files.indexOf('files-input') - 1]).toBe('files-diff');
  });

  it('maps Brief and Log to a text pane each', () => {
    expect(hitTest(regionsFor({ tab: 'brief' }), { x: 10, y: 20 })).toEqual(pane('brief-text'));
    expect(hitTest(regionsFor({ tab: 'log' }), { x: 10, y: 20 })).toEqual(pane('log-text'));
    expect(hitTest(regionsFor({ tab: 'log' }), { x: 10, y: 4 })).toBeUndefined();
  });
});

describe('taskViewRegions of several panes', () => {
  const FILES_BOX = { x: 0, y: 5, width: 60, height: 6 };
  const CHAT_BOX = { ...FILES_BOX, y: 11 };

  function view(name: 'chat' | 'files', panel: Box): PaneRegionsInput {
    const layout = taskViewLayout({ panel, fileNames: [] });
    const text = { lines: Array.from({ length: 30 }, () => plainLine('x')), scroll: 0 };

    return { kind: 'view', view: name, layout, state: INITIAL_VIEW, contents: { 'files-diff': text } };
  }

  it('keeps every region inside its pane', () => {
    const regions = taskViewRegions({
      tabs: DEFAULT_TABS,
      headerRows: 3,
      fileCount: 0,
      panes: [view('files', FILES_BOX), view('chat', CHAT_BOX)],
      artifactUrls: [],
      changes: { listItems: [0, 1], hunkRows: [0] },
    });

    const outside = regions.filter(({ target, y, height, x, width }) => {
      const box = target.kind === 'pane' && viewOfPane(target.pane) === 'chat' ? CHAT_BOX : FILES_BOX;

      return (
        target.kind === 'pane' &&
        (y < box.y || y + height > box.y + box.height || x < box.x || x + width > box.x + box.width)
      );
    });

    expect(outside).toEqual([]);
    expect(hitTest(regions, { x: 3, y: 10 })).toEqual(pane('files-diff'));
    expect(hitTest(regions, { x: 3, y: 11 })).toEqual(pane('chat-history'));
  });
});

/** A list line of the task at `index`, with `fold` in the graph. */
function taskLine(index: number, fold?: TaskFold): TaskListEntry {
  const row = { view: taskView(`T-${index}`, { status: 'ready' }), group: 'queued' as const };

  return { kind: 'task', row, index, ...(fold === undefined ? {} : { node: { prefix: '', alsoWaitsFor: [], fold } }) };
}

describe('dashboardRegions', () => {
  const window = Array.from({ length: 26 }, (_, index) => taskLine(index + 4));

  it.each([
    { columns: 120, rows: 40, rowPoint: { x: 3, y: 3 }, detailPoint: { x: 100, y: 20 } },
    { columns: 80, rows: 24, rowPoint: { x: 3, y: 3 }, detailPoint: { x: 10, y: 18 } },
  ])(
    'maps each list line to its task and the detail at $columns x $rows',
    ({ columns, rows, rowPoint, detailPoint }) => {
      const regions = dashboardRegions({
        layout: dashboardLayout({ columns, rows }),
        lineEntries: window,
        foldColumn: undefined,
      });

      expect(hitTest(regions, rowPoint)).toEqual(pane('dashboard-list', 5));
      expect(hitTest(regions, detailPoint)).toEqual(pane('dashboard-detail'));
    }
  );

  it('maps no row past the last task', () => {
    const regions = dashboardRegions({
      layout: dashboardLayout({ columns: 120, rows: 40 }),
      lineEntries: [taskLine(0), taskLine(1)],
      foldColumn: undefined,
    });

    expect(hitTest(regions, { x: 3, y: 3 })).toEqual(pane('dashboard-list', 1));
    expect(hitTest(regions, { x: 3, y: 4 })).toEqual(pane('dashboard-list'));
  });

  it('maps a group heading line to the list pane without a row', () => {
    const regions = dashboardRegions({
      layout: dashboardLayout({ columns: 120, rows: 40 }),
      lineEntries: [taskLine(0), { kind: 'heading', text: 'Queue' }, taskLine(1)],
      foldColumn: undefined,
    });

    expect(hitTest(regions, { x: 3, y: 3 })).toEqual(pane('dashboard-list'));
    expect(hitTest(regions, { x: 3, y: 4 })).toEqual(pane('dashboard-list', 1));
  });

  it('maps the two border rows where the list meets the detail to the divider', () => {
    const regions = dashboardRegions({
      layout: dashboardLayout({ columns: 120, rows: 40 }),
      lineEntries: window,
      foldColumn: undefined,
    });

    expect(hitTest(regions, { x: 0, y: 13 })).toEqual({ kind: 'divider' });
    expect(hitTest(regions, { x: 119, y: 14 })).toEqual({ kind: 'divider' });
    expect(hitTest(regions, { x: 3, y: 12 })).toEqual(pane('dashboard-list', 14));
    expect(hitTest(regions, { x: 3, y: 15 })).toEqual(pane('dashboard-detail'));
  });

  it('maps the two border columns of panes side by side to the divider', () => {
    const layout = dashboardLayout(
      { columns: 160, rows: 40 },
      { layout: { ...DEFAULT_LAYOUT, dashboard: LIST_ON_THE_RIGHT } }
    );

    const regions = dashboardRegions({ layout, lineEntries: window, foldColumn: undefined });

    expect([86, 87, 88, 89].map(x => hitTest(regions, { x, y: 4 }))).toEqual([
      pane('dashboard-detail'),
      { kind: 'divider' },
      { kind: 'divider' },
      pane('dashboard-list', 6),
    ]);
  });

  it('has no divider when only the list shows', () => {
    const regions = dashboardRegions({
      layout: dashboardLayout({ columns: 80, rows: 23 }),
      lineEntries: [taskLine(0), taskLine(1)],
      foldColumn: undefined,
    });

    expect(regions.some(region => region.target.kind === 'divider')).toBe(false);
  });

  describe('fold markers', () => {
    const layout = dashboardLayout({ columns: 120, rows: 40 });
    const marker = (row: number): HitTarget => ({ kind: 'pane', pane: 'dashboard-list', row, fold: true });

    const lineEntries: TaskListEntry[] = [
      taskLine(0, { kind: 'expanded' }),
      { kind: 'heading', text: 'Queue' },
      taskLine(1, { kind: 'collapsed', hiddenCount: 2, needsYou: false }),
      taskLine(2, { kind: 'none' }),
    ];

    it('maps the three cells of a marker to the fold of its task', () => {
      const regions = dashboardRegions({ layout, lineEntries, foldColumn: 4 });

      expect([5, 6, 8, 9].map(x => hitTest(regions, { x, y: 2 }))).toEqual([
        pane('dashboard-list', 0),
        marker(0),
        marker(0),
        pane('dashboard-list', 0),
      ]);

      expect(hitTest(regions, { x: 6, y: 4 })).toEqual(marker(1));
    });

    it('has no marker on a heading or a task that hides nothing', () => {
      const regions = dashboardRegions({ layout, lineEntries, foldColumn: 4 });

      expect(hitTest(regions, { x: 6, y: 3 })).toEqual(pane('dashboard-list'));
      expect(hitTest(regions, { x: 6, y: 5 })).toEqual(pane('dashboard-list', 2));
    });

    it('has no marker under the list rows or without a fold column', () => {
      const tall = Array.from({ length: 60 }, (_, index) => taskLine(index, { kind: 'expanded' }));
      const isMarker = ({ target }: HitRegion) => target.kind === 'pane' && target.fold === true;

      expect(dashboardRegions({ layout, lineEntries: tall, foldColumn: 4 }).filter(isMarker)).toHaveLength(
        layout.listRows
      );

      expect(dashboardRegions({ layout, lineEntries: tall, foldColumn: undefined }).filter(isMarker)).toEqual([]);
    });
  });
});
