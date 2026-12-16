import { describe, expect, it } from 'vitest';

import type { TaskDetailData } from './dashboard/task-detail-data.js';
import type { FileChatStatus } from './task-view/files/files-panes.js';
import type { TaskViewData } from './task-view/task-view-data.js';

import { changedFile, changedHunk, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { dashboardRows } from '../views/task-order.js';
import { hitTest } from './hit-regions.js';
import { CARD_BODY_TOP, PANEL_TOP } from './screen-layout.js';
import { buildTaskViewModel } from './task-view/task-view-model.js';
import { INITIAL_VIEW, type ViewState } from './task-view/task-view-state.js';
import { span } from './text/styled-text.js';
import { buildDashboardFrame, buildViewFrame, selectedArtifactRow, selectedLinkOf, viewPanes } from './view-frame.js';

const PR_URL = 'https://github.com/acme/app/pull/6';
const ARTIFACT_URL = 'https://claude.ai/artifact/abc';
const SIZE = { columns: 80, rows: 30 };

function viewData(): TaskViewData {
  const files = [
    { name: 'brief.md', lines: ['# Tabs'] },
    { name: 'design.md', lines: [`Design canvas: ${ARTIFACT_URL}`] },
  ];

  const model = buildTaskViewModel({
    view: taskView('T-001', { status: 'running' }),
    config: tuiTestConfig(),
    files,
    events: [],
    runChats: [],
    runLogLinks: [PR_URL],
    taskDir: '/repo/.factory/tasks/T-001',
  });

  return { model, files };
}

const DETAIL: TaskDetailData = {
  resumeCommand: undefined,
  files: ['brief.md', 'design.md'],
  logTitle: 'Log',
  logLines: ['started'],
};

function frameAt(state: Partial<ViewState>) {
  return buildViewFrame({
    data: viewData(),
    detail: DETAIL,
    viewState: { ...INITIAL_VIEW, ...state },
    size: SIZE,
    files: undefined,
  });
}

describe('buildViewFrame', () => {
  it('selects the Artifacts link only while the Artifacts card has focus', () => {
    expect(selectedLinkOf(frameAt({ focus: 'panel', card: 'artifacts', link: 1 }))).toBe(ARTIFACT_URL);
    expect(selectedLinkOf(frameAt({ focus: 'panel', card: 'brief', link: 1 }))).toBeUndefined();
    expect(selectedLinkOf(frameAt({ focus: 'tabs', card: 'artifacts', link: 1 }))).toBeUndefined();
    expect(selectedLinkOf(undefined)).toBeUndefined();
  });

  it('keeps the selected link on its Artifacts row, clamped to the last link', () => {
    const frame = frameAt({ tab: 'overview', focus: 'panel', link: 9 });

    expect(selectedArtifactRow(frame)).toBe(frame.selectableRows.at(-1));
    expect(frame.focus.linkCount).toBe(2);
  });

  it('clamps the scroll of the shown tab to its lines and builds the regions of that tab', () => {
    const frame = frameAt({ tab: 'log', focus: 'panel', scroll: 50 });

    expect(frame.lines.length).toBe(2);
    expect(frame.scroll).toBe(0);
    expect(hitTest(frame.regions, { x: 10, y: PANEL_TOP + 3 })).toEqual({ kind: 'pane', pane: 'text', row: undefined });
  });
});

describe('buildViewFrame on the Files tab', () => {
  const LONG = changedFile('a.ts', {
    hunks: [1, 50].map(start => changedHunk({ start, lines: Array.from({ length: 11 }, () => '+x') })),
  });

  function filesFrameAt(state: Partial<ViewState>, message?: FileChatStatus) {
    return buildViewFrame({
      data: viewData(),
      detail: DETAIL,
      viewState: { ...INITIAL_VIEW, tab: 'files', focus: 'panel', ...state },
      size: SIZE,
      files: {
        changes: { kind: 'read', set: sampleChangeSet([LONG, changedFile('b.ts')]) },
        message,
        keys: { reload: 'u', showMore: 'e' },
      },
    });
  }

  it('feeds the diff to the focus machine and the hit regions', () => {
    const frame = filesFrameAt({ scroll: 10 });

    expect(frame.focus).toMatchObject({ changePaths: ['a.ts', 'b.ts'], hunkRows: [0, 12], lineCount: 24 });
    expect(Object.keys(viewPanes(frame))).toEqual(['files-diff']);
    const { diff } = frame.layout.files;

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
});

describe('viewPanes', () => {
  it.each([
    {
      tab: 'overview' as const,
      panes: ['overview-brief', 'overview-artifacts', 'overview-decisions', 'overview-live-chat'],
    },
    { tab: 'chat' as const, panes: ['chat-history'] },
    { tab: 'context' as const, panes: ['context-reader'] },
    { tab: 'brief' as const, panes: ['text'] },
  ])('$tab', ({ tab, panes }) => {
    const frame = frameAt({ tab });

    expect(Object.keys(viewPanes(frame))).toEqual(panes);
  });
});

describe('buildDashboardFrame', () => {
  it('windows the list so the selected task has a row region', () => {
    const views = Array.from({ length: 40 }, (_, index) =>
      taskView(`T-${String(index).padStart(3, '0')}`, { status: 'ready' })
    );

    const frame = buildDashboardFrame({
      size: SIZE,
      rows: dashboardRows(views, false),
      selected: views[39],
      ratio: undefined,
    });

    const rows = frame.regions.flatMap(region =>
      region.target.kind === 'pane' && region.target.row !== undefined ? [region.target.row] : []
    );

    expect(rows.at(-1)).toBe(39);
    expect(rows).toHaveLength(frame.layout.listRows);
  });

  it('lays the split out at the ratio', () => {
    const views = [taskView('T-001', { status: 'ready' })];

    const frame = buildDashboardFrame({
      size: { columns: 160, rows: 40 },
      rows: dashboardRows(views, false),
      selected: views[0],
      ratio: 0.5,
    });

    expect(frame.layout.list.width).toBe(80);
  });

  it('gives the queue heading line no row, so the rows below it still hit their tasks', () => {
    const views = [
      taskView('T-001', { status: 'running', runs: [] }),
      taskView('T-002', { status: 'ready', queueRank: 'a0' }),
    ];

    const frame = buildDashboardFrame({
      size: SIZE,
      rows: dashboardRows(views, false),
      selected: views[0],
      ratio: undefined,
    });

    const top = frame.layout.list.y + CARD_BODY_TOP;
    expect(hitTest(frame.regions, { x: 3, y: top })).toEqual({ kind: 'pane', pane: 'dashboard-list', row: 0 });
    expect(hitTest(frame.regions, { x: 3, y: top + 1 })).toEqual({ kind: 'pane', pane: 'dashboard-list' });
    expect(hitTest(frame.regions, { x: 3, y: top + 2 })).toEqual({ kind: 'pane', pane: 'dashboard-list', row: 1 });
  });
});
