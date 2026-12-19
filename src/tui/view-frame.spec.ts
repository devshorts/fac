import { describe, expect, it } from 'vitest';

import type { InboxEvent } from '../tasks/task-state.js';
import type { TaskDetailData } from './dashboard/task-detail-data.js';
import type { FileChatStatus } from './task-view/files/files-panes.js';
import type { TaskViewData } from './task-view/task-view-data.js';

import { changedFile, changedHunk, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { gatePaneBuild, gatePaneOf } from '../testing/gate-pane-fixture.js';
import { column, DEFAULT_TABS, pane, row, treeOf } from '../testing/layout-trees.js';
import { requiredValue } from '../testing/required-value.js';
import { dashboardRows } from '../views/task-order.js';
import { dashboardLayout } from './dashboard/dashboard-layout.js';
import { buildGatePane } from './dashboard/detail-pane.js';
import { flatListContent } from './dashboard/task-list-content.js';
import { type HitRegion, hitTest, overviewPane } from './hit-regions.js';
import { EMPTY_EDITOR } from './line-editor.js';
import { CARD_BODY_TOP, CARD_CHROME_ROWS, panelTop, type TerminalSize } from './screen-layout.js';
import { OVERVIEW_CARD_SPECS } from './task-view/overview-card-specs.js';
import { type OverviewFrame } from './task-view/overview-frame.js';
import { StageBarsView } from './task-view/stage-bars-view.js';
import { stepMouse } from './task-view/task-view-focus.js';
import { buildTaskViewModel } from './task-view/task-view-model.js';
import { FOLLOW, INITIAL_VIEW, type SingleView, type ViewState } from './task-view/task-view-state.js';
import { taskViewTabs, withGateTab } from './task-view/task-view-tabs.js';
import { lineText, span } from './text/styled-text.js';
import {
  buildDashboardFrame,
  buildViewFrame,
  selectedLinkOf,
  selectedLinkRow,
  type ViewFrame,
  viewPane,
  type ViewPaneFrame,
  viewPanes,
} from './view-frame.js';

const PR_URL = 'https://github.com/acme/app/pull/6';
const ARTIFACT_URL = 'https://claude.ai/artifact/abc';
const SIZE = { columns: 80, rows: 30 };
const NO_DRAFTS = { chat: EMPTY_EDITOR, files: EMPTY_EDITOR };

const PREVIEW_URL = 'https://example.com/boards/choice-3-1';

/** A gate longer than the panel, whose third question links a preview. */
const LINKING_GATE = GateFixture.fourByFour('plan');

/** What a frame draws the Overview and the gate from, at a fixed time and before the first read of the changes. */
const OVERVIEW_INPUTS = {
  now: new Date('2026-01-01T12:00:00.000Z'),
  timelineView: new StageBarsView(),
  changes: undefined,
  gatePane: gatePaneOf(LINKING_GATE),
};

function viewData(events: InboxEvent[] = []): TaskViewData {
  const files = [
    { name: 'brief.md', lines: ['# Tabs'] },
    { name: 'design.md', lines: [`Design canvas: ${ARTIFACT_URL}`] },
  ];

  const model = buildTaskViewModel({
    view: taskView('T-001', { status: 'running' }),
    config: tuiTestConfig(),
    files,
    events,
    runChats: [],
    runLogLinks: [PR_URL],
    boardLinks: [],
    taskDir: '/repo/.factory/tasks/T-001',
  });

  return { model, files, toolTimings: [] };
}

const DETAIL: TaskDetailData = {
  resumeCommand: undefined,
  files: ['brief.md', 'design.md'],
  logTitle: 'Log',
  logLines: ['started'],
};

/** The Overview of the first pane with cards. */
function overviewOf(frame: ViewFrame): OverviewFrame {
  const cards = frame.panes.find(pane => pane.kind === 'cards');

  return requiredValue(cards?.kind === 'cards' ? cards.overview : undefined, 'cards pane');
}

function filesPaneOf(frame: ViewFrame): ViewPaneFrame {
  return requiredValue(viewPane(frame, 'files'), 'files pane');
}

function panesDrawn(frame: ViewFrame): string[] {
  return frame.panes.flatMap(pane => Object.keys(viewPanes(pane)));
}

function frameAt(state: Partial<ViewState>) {
  return buildViewFrame({
    ...OVERVIEW_INPUTS,
    data: viewData(),
    detail: DETAIL,
    tabs: DEFAULT_TABS,
    viewState: { ...INITIAL_VIEW, ...state },
    size: SIZE,
    files: undefined,
    drafts: NO_DRAFTS,
  });
}

describe('buildViewFrame', () => {
  it('selects the link only while the Links card has focus', () => {
    expect(selectedLinkOf(frameAt({ focus: 'panel', card: 'links', link: 1 }))).toBe(ARTIFACT_URL);
    expect(selectedLinkOf(frameAt({ focus: 'panel', card: 'now', link: 1 }))).toBeUndefined();
    expect(selectedLinkOf(frameAt({ focus: 'tabs', card: 'links', link: 1 }))).toBeUndefined();
    expect(selectedLinkOf(undefined)).toBeUndefined();
  });

  it('keeps the selected link on its row in Links, clamped to the last link', () => {
    const frame = frameAt({ tab: 'overview', focus: 'panel', link: 9 });

    const overview = overviewOf(frame);
    expect(selectedLinkRow(overview, frame.shown.link)).toBe(overview.selectableRows.at(-1));
    expect(frame.focus.linkCount).toBe(2);
  });

  it('clamps the scroll of the shown tab to its lines and builds the regions of that tab', () => {
    const frame = frameAt({ tab: 'log', focus: 'panel', scroll: 50 });

    expect(frame.panes).toHaveLength(1);
    expect(viewPane(frame, 'log')).toMatchObject({ lines: { length: 2 }, scroll: 0 });

    expect(hitTest(frame.regions, { x: 10, y: panelTop(2) + 3 })).toEqual({
      kind: 'pane',
      pane: 'log-text',
      row: undefined,
    });
  });
});

describe('the gate tab of buildViewFrame', () => {
  const isPreview = ({ target }: HitRegion) => target.kind === 'link' && target.url === PREVIEW_URL;

  /** The frame with the gate scrolled so that the line before its preview link is the first one shown, less `above`. */
  function scrolledFrame(above: number) {
    return buildViewFrame({
      ...OVERVIEW_INPUTS,
      data: viewData(),
      detail: DETAIL,
      tabs: withGateTab(DEFAULT_TABS),
      viewState: { ...INITIAL_VIEW, tab: 'gate' },
      size: SIZE,
      files: undefined,
      drafts: NO_DRAFTS,
      gatePane: layout => {
        const { lines, extent } = buildGatePane(gatePaneBuild(LINKING_GATE, { layout }));
        const link = lines.findIndex(line => line.spans.some(piece => piece.url === PREVIEW_URL));
        const stored = { taskId: extent.taskId, gateKey: extent.gateKey, position: link - above };

        return buildGatePane(gatePaneBuild(LINKING_GATE, { layout, stored }));
      },
    });
  }

  it('fills the panel inside its border and puts a link where it is drawn', () => {
    const frame = scrolledFrame(2);
    const region = requiredValue(frame.regions.find(isPreview), 'preview link');

    expect(frame.gate?.window.rows).toBe(frame.panel.height - 2);
    expect(region.y).toBe(panelTop(2) + 1 + 2);
    expect(hitTest(frame.regions, { x: 1, y: region.y })).toEqual({ kind: 'pane', pane: 'gate-panel', row: undefined });
  });

  it('has no link under the sign row', () => {
    const viewport = requiredValue(scrolledFrame(0).gate, 'gate pane').window.viewport;

    expect(scrolledFrame(viewport - 1).regions.some(isPreview)).toBe(true);
    expect(scrolledFrame(viewport).regions.some(isPreview)).toBe(false);
  });

  it('builds no gate pane on another tab', () => {
    expect(frameAt({ tab: 'log' }).gate).toBeUndefined();
  });
});

describe('the Decisions card of buildViewFrame', () => {
  it('takes a row for each row its decisions wrap onto', () => {
    const reason = `waits for ${'the other task '.repeat(8)}`;

    const frame = buildViewFrame({
      ...OVERVIEW_INPUTS,
      data: viewData([{ type: 'pause', source: 'cli', reason, at: '2026-01-01T09:30:00.000Z' }]),
      detail: DETAIL,
      tabs: DEFAULT_TABS,
      viewState: { ...INITIAL_VIEW, focus: 'panel', card: 'decisions' },
      size: SIZE,
      files: undefined,
      drafts: NO_DRAFTS,
    });

    const overview = overviewOf(frame);
    expect(overview.windows.cards.decisions.lines).toHaveLength(3);
    expect(overview.layout.boxes.decisions?.height).toBe(3 + CARD_CHROME_ROWS);
  });
});

describe('buildViewFrame on the Files tab', () => {
  const LONG = changedFile('a.ts', {
    hunks: [1, 50].map(start => changedHunk({ start, lines: Array.from({ length: 11 }, () => '+x') })),
  });

  function filesFrameAt(state: Partial<ViewState>, message?: FileChatStatus, draft = '') {
    return buildViewFrame({
      ...OVERVIEW_INPUTS,
      data: viewData(),
      detail: DETAIL,
      tabs: DEFAULT_TABS,
      viewState: { ...INITIAL_VIEW, tab: 'files', focus: 'panel', ...state },
      size: SIZE,
      files: {
        changes: { kind: 'read', set: sampleChangeSet([LONG, changedFile('b.ts')]) },
        message,
        keys: { reload: 'u', showMore: 'e' },
      },
      drafts: { chat: EMPTY_EDITOR, files: { text: draft } },
    });
  }

  it('feeds the diff to the focus machine and the hit regions', () => {
    const frame = filesFrameAt({ scroll: 10 });

    expect(frame.focus).toMatchObject({ changeCount: 2, hunkRows: [0, 12], lineCount: 24 });
    expect(frame.focus.changeRows.map(row => row.kind === 'file' && row.file.path)).toEqual(['a.ts', 'b.ts']);
    expect(panesDrawn(frame)).toEqual(['files-diff']);
    const { diff } = filesPaneOf(frame).layout.files;

    expect(hitTest(frame.regions, { x: 5, y: diff.y + CARD_BODY_TOP + 1 })).toEqual({
      kind: 'pane',
      pane: 'files-diff',
      row: 0,
    });

    expect(hitTest(frame.regions, { x: 5, y: diff.y + CARD_BODY_TOP + 2 })).toEqual({
      kind: 'pane',
      pane: 'files-diff',
      row: 1,
    });
  });

  it('gives an error the rows it wraps onto, out of the diff', () => {
    const error = { spans: [span(`Not sent: ${'word '.repeat(28)}`, 'red')], error: true };

    const plain = filesFrameAt({});
    const failed = filesFrameAt({}, error);

    expect(failed.files?.status).toHaveLength(2);
    expect(failed.focus.viewport).toBe(plain.focus.viewport - 1);
  });

  /** The second hunk selected, with its header on the last diff row above a one-row input. */
  const AT_THE_BOTTOM: Partial<ViewState> = { focus: 'input', hunk: 1, scroll: 5 };
  const FOUR_ROWS = 'a\nb\nc\nd';

  it('keeps the selected hunk on screen as the input grows', () => {
    const before = filesFrameAt(AT_THE_BOTTOM);
    expect(filesPaneOf(before).scroll).toBe(5);
    expect(filesPaneOf(before).scroll + before.focus.viewport - 1).toBe(before.focus.hunkRows[1]);

    const grown = filesFrameAt(AT_THE_BOTTOM, undefined, FOUR_ROWS);

    expect(filesPaneOf(grown).layout.files.input?.height).toBe(4 + 3);
    expect(filesPaneOf(grown).scroll).toBe(grown.focus.hunkRows[1]);
    expect(grown.shown.scroll).toBe(filesPaneOf(grown).scroll);
  });

  it('scrolls from the displayed row with the wheel', () => {
    const frame = filesFrameAt(AT_THE_BOTTOM, undefined, FOUR_ROWS);
    const { shown, focus } = frame;

    const { state } = stepMouse(
      shown,
      {
        event: { kind: 'wheel', button: 'down', x: 5, y: 20 },
        target: { kind: 'pane', pane: 'files-diff', row: undefined },
      },
      focus
    );

    expect(state.scroll).toBe(filesPaneOf(frame).scroll + 3);
  });

  it('leaves the diff where it is while the input is closed', () => {
    expect(filesPaneOf(filesFrameAt({ hunk: 0, scroll: 15 }, undefined, FOUR_ROWS)).scroll).toBe(12);
  });
});

describe('buildViewFrame on a Files tree longer than its card', () => {
  const FILES = Array.from({ length: 40 }, (_, index) =>
    changedFile(`src/dir-${Math.floor(index / 5)}/file-${String(index).padStart(2, '0')}.ts`)
  );

  /** `src/`, then each directory above its five files. */
  const ROW_LABELS = [
    'src/',
    ...Array.from({ length: 8 }, (_, dir) => [
      `dir-${dir}/`,
      ...FILES.slice(dir * 5, dir * 5 + 5).map(file => file.path.slice(-'file-00.ts'.length)),
    ]).flat(),
  ];

  /** Each line of the tree on screen, with what a press on it hits. */
  function treeLines(size: TerminalSize, change: number) {
    const frame = buildViewFrame({
      ...OVERVIEW_INPUTS,
      data: viewData(),
      detail: DETAIL,
      tabs: DEFAULT_TABS,
      viewState: { ...INITIAL_VIEW, tab: 'files', focus: 'panel', change },
      size,
      files: {
        changes: { kind: 'read', set: sampleChangeSet(FILES) },
        message: undefined,
        keys: { reload: 'u', showMore: 'e' },
      },
      drafts: NO_DRAFTS,
    });

    const { list } = filesPaneOf(frame).layout.files;

    return requiredValue(frame.files, 'files frame')
      .list.slice(1)
      .map((line, index) => ({
        text: lineText(line),
        hit: hitTest(frame.regions, { x: list.x + 3, y: list.y + CARD_BODY_TOP + index }),
      }));
  }

  it.each([
    { columns: 120, rows: 30 },
    { columns: 80, rows: 24 },
  ])('keeps the row of each selected file in view and clickable at $columns x $rows', size => {
    FILES.forEach((file, change) => {
      const selected = treeLines(size, change).filter(line => line.text.startsWith('> '));

      const name = file.path.slice(-'file-00.ts'.length);

      expect(selected.map(line => line.hit)).toEqual([
        { kind: 'pane', pane: 'files-list', row: ROW_LABELS.indexOf(name) },
      ]);

      expect(selected[0]?.text).toContain(name);
    });
  });

  it.each([
    { columns: 120, rows: 30 },
    { columns: 80, rows: 24 },
  ])('hits the file or directory each line names, at $columns x $rows', size => {
    const lines = FILES.flatMap((_, change) => treeLines(size, change));

    const named = lines.map(({ text }) => {
      const label = /file-\d+\.ts|dir-\d\/|src\//.exec(text)?.[0] ?? '';

      return { kind: 'pane', pane: 'files-list', row: ROW_LABELS.indexOf(label) };
    });

    expect(lines.map(line => line.hit)).toEqual(named);
    expect(new Set(named.map(hit => hit.row)).size).toBeGreaterThan(FILES.length);
  });
});

describe('buildViewFrame on a tab with several panes', () => {
  const FILES = {
    changes: {
      kind: 'read' as const,
      set: sampleChangeSet([changedFile('a.ts', { hunks: [changedHunk({ start: 1, lines: ['+x', '+y'] })] })]),
    },
    message: undefined,
    keys: { reload: 'u', showMore: 'e' },
  };

  function besideChat(view: SingleView, columns: number, state: Partial<ViewState> = {}): ViewFrame {
    return buildViewFrame({
      ...OVERVIEW_INPUTS,
      data: viewData(),
      detail: DETAIL,
      tabs: taskViewTabs(treeOf(['Work', row(pane(view), pane('chat'))])),
      viewState: { ...INITIAL_VIEW, tab: 'chat', ...state },
      size: { columns, rows: 40 },
      files: view === 'files' ? FILES : undefined,
      drafts: NO_DRAFTS,
    });
  }

  it.each((['brief', 'context', 'files'] as const).flatMap(view => [120, 220].map(columns => ({ view, columns }))))(
    'lays out $view in half a screen of $columns columns',
    ({ view, columns }) => {
      const frame = besideChat(view, columns);
      const { layout, lines } = requiredValue(viewPane(frame, view), view);

      expect(layout.panel).toEqual({ ...frame.panel, width: columns / 2 });
      expect(viewPane(frame, 'chat')?.layout.panel).toEqual({ ...frame.panel, x: columns / 2, width: columns / 2 });
      const longest = Math.max(...lines.map(line => lineText(line).length));
      expect(longest).toBeGreaterThan(0);
      expect(longest).toBeLessThanOrEqual(columns / 2 - 4);
    }
  );

  it.each([
    { columns: 120, arrangement: 'stacked' },
    { columns: 220, arrangement: 'side-by-side' },
  ])('draws Files $arrangement in half of $columns columns', ({ columns, arrangement }) => {
    expect(filesPaneOf(besideChat('files', columns)).layout.files.arrangement).toBe(arrangement);
  });

  it('shows the boards notice on the first pane with cards only', () => {
    const data = viewData();
    const tree = row(pane('chat'), column(row(pane('now'), pane('links')), row(pane('log'), pane('decisions'))));

    const frame = buildViewFrame({
      ...OVERVIEW_INPUTS,
      data: { ...data, model: { ...data.model, boardsNotice: 'Boards not published' } },
      detail: DETAIL,
      tabs: taskViewTabs(treeOf(['Work', tree])),
      viewState: { ...INITIAL_VIEW, tab: 'chat', focus: 'input', card: 'links' },
      size: { columns: 120, rows: 20 },
      files: undefined,
      drafts: NO_DRAFTS,
    });

    const cards = frame.panes.filter(shown => shown.kind === 'cards');
    expect(cards.map(({ overview }) => overview.notice)).toEqual(['Boards not published', undefined]);
    expect(cards.map(({ overview }) => Object.keys(overview.layout.boxes))).toEqual([['now', 'links'], ['decisions']]);
  });

  it('resolves the changed files and gives their windows while Chat has the keys', () => {
    const frame = besideChat('files', 120, { focus: 'input', scroll: FOLLOW });

    expect(frame.shown).toMatchObject({ tab: 'chat', focus: 'input', scroll: FOLLOW, changePath: 'a.ts' });
    expect(filesPaneOf(frame).state.focus).toBe('tabs');
    expect(filesPaneOf(frame).layout.files.input).toBeUndefined();

    expect(frame.focus.others).toEqual({
      files: { lineCount: filesPaneOf(frame).lines.length, viewport: filesPaneOf(frame).layout.files.diffViewport },
    });
  });
});

describe('viewPanes', () => {
  it.each([
    {
      tab: 'overview' as const,
      panes: OVERVIEW_CARD_SPECS.map(({ id }) => overviewPane(id)),
    },
    { tab: 'chat' as const, panes: ['chat-history'] },
    { tab: 'context' as const, panes: ['context-reader'] },
    { tab: 'brief' as const, panes: ['brief-text'] },
  ])('$tab', ({ tab, panes }) => {
    const frame = frameAt({ tab });

    expect(panesDrawn(frame)).toEqual(panes);
  });
});

describe('buildDashboardFrame', () => {
  it('windows the list so the selected task has a row region', () => {
    const views = Array.from({ length: 40 }, (_, index) =>
      taskView(`T-${String(index).padStart(3, '0')}`, { status: 'ready' })
    );

    const frame = buildDashboardFrame({
      layout: dashboardLayout(SIZE),
      content: flatListContent(dashboardRows(views, false)),
      selected: views[39],
    });

    const rows = frame.regions.flatMap(region =>
      region.target.kind === 'pane' && region.target.row !== undefined ? [region.target.row] : []
    );

    expect(rows.at(-1)).toBe(39);
    expect(rows).toHaveLength(frame.layout.listRows);
  });

  it('gives the queue heading line no row, so the rows below it still hit their tasks', () => {
    const views = [
      taskView('T-001', { status: 'running', runs: [] }),
      taskView('T-002', { status: 'ready', queueRank: 'a0' }),
    ];

    const frame = buildDashboardFrame({
      layout: dashboardLayout(SIZE),
      content: flatListContent(dashboardRows(views, false)),
      selected: views[0],
    });

    const top = frame.layout.list.y + CARD_BODY_TOP;
    expect(hitTest(frame.regions, { x: 3, y: top })).toEqual({ kind: 'pane', pane: 'dashboard-list', row: 0 });
    expect(hitTest(frame.regions, { x: 3, y: top + 1 })).toEqual({ kind: 'pane', pane: 'dashboard-list' });
    expect(hitTest(frame.regions, { x: 3, y: top + 2 })).toEqual({ kind: 'pane', pane: 'dashboard-list', row: 1 });
  });
});
