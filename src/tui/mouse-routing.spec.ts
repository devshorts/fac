import { describe, expect, it } from 'vitest';

import type { MouseEvent } from './terminal/mouse-events.js';

import { taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { gatePaneOf } from '../testing/gate-pane-fixture.js';
import { DEFAULT_TABS, pane as layoutPane, row, treeOf } from '../testing/layout-trees.js';
import { requiredValue } from '../testing/required-value.js';
import { dashboardRows } from '../views/task-order.js';
import { dashboardLayout } from './dashboard/dashboard-layout.js';
import { flatListContent, graphListContent } from './dashboard/task-list-content.js';
import { EMPTY_EDITOR } from './line-editor.js';
import { type MouseRouteContext, routeMouse } from './mouse-routing.js';
import { type TaskViewPaneBoxes, taskViewPaneBoxes } from './screen-layout.js';
import { StageBarsView } from './task-view/stage-bars-view.js';
import { buildTaskViewModel } from './task-view/task-view-model.js';
import { FOLLOW, INITIAL_VIEW, type SingleView, type ViewState } from './task-view/task-view-state.js';
import { type TaskViewTabs, taskViewTabs, withGateTab } from './task-view/task-view-tabs.js';
import { buildDashboardFrame, buildViewFrame, type ViewFrame, viewPane } from './view-frame.js';

const SIZE = { columns: 80, rows: 30 };
const FIRST_VIEW = taskView('T-001', { status: 'paused' });
const VIEWS = [FIRST_VIEW, taskView('T-002', { status: 'paused' })];

const DASHBOARD = buildDashboardFrame({
  layout: dashboardLayout(SIZE),
  content: flatListContent(dashboardRows(VIEWS, false)),
  selected: VIEWS[0],
});

const DIVIDER_Y = DASHBOARD.layout.list.height - 1;

function wheel(button: 'down' | 'up', x = 3, y = 3): MouseEvent {
  return { kind: 'wheel', button, x, y };
}

function leftPress(x: number, y: number): MouseEvent {
  return { kind: 'press', button: 'left', x, y };
}

function leftDrag(x: number, y: number): MouseEvent {
  return { kind: 'drag', button: 'left', x, y };
}

function leftRelease(x: number, y: number): MouseEvent {
  return { kind: 'release', button: 'left', x, y };
}

function dashboardContext(overrides: Partial<MouseRouteContext> = {}): MouseRouteContext {
  return {
    mode: 'browse',
    frame: undefined,
    dashboard: DASHBOARD,
    visible: VIEWS,
    dragging: false,
    approvalFileShown: false,
    ...overrides,
  };
}

/** The frame's header has a note. */
const TAB_STRIP_ROW = 3;

function paneBoxes(frame: ViewFrame, view: SingleView): TaskViewPaneBoxes {
  return taskViewPaneBoxes(requiredValue(viewPane(frame, view), view).layout);
}

/** A frame of the task view over one task file of 60 lines. */
function viewFrame(viewState: ViewState, tabs: TaskViewTabs = DEFAULT_TABS): ViewFrame {
  const files = [{ name: 'brief.md', lines: Array.from({ length: 60 }, (_, index) => `- line ${index}`) }];
  const fileNames = files.map(file => file.name);

  const model = buildTaskViewModel({
    view: FIRST_VIEW,
    config: tuiTestConfig(),
    files,
    events: [],
    runChats: [],
    runLogLinks: [],
    boardLinks: [],
    taskDir: '/t',
  });

  return buildViewFrame({
    data: { model, files, toolTimings: [] },
    detail: { resumeCommand: undefined, files: fileNames, logTitle: 'Log', logLines: [] },
    tabs: viewState.tab === 'gate' ? withGateTab(tabs) : tabs,
    viewState,
    files: undefined,
    drafts: { chat: EMPTY_EDITOR, files: EMPTY_EDITOR },
    size: SIZE,
    now: new Date('2026-01-01T12:00:00.000Z'),
    timelineView: new StageBarsView(),
    changes: undefined,
    gatePane: gatePaneOf(GateFixture.fourByFour('plan')),
  });
}

describe('routeMouse', () => {
  it.each([
    { name: 'wheel up scrolls the help back', event: wheel('up'), expected: { kind: 'scroll-help', delta: -3 } },
    { name: 'wheel down scrolls the help on', event: wheel('down'), expected: { kind: 'scroll-help', delta: 3 } },
    { name: 'a press closes the help', event: leftPress(5, 5), expected: { kind: 'close-help' } },
  ])('help: $name', ({ event, expected }) => {
    expect(routeMouse(event, dashboardContext({ mode: 'help' }))).toEqual(expected);
  });

  it.each(['graph', 'decisions'] as const)('scrolls the %s overlay with the wheel and ignores presses on it', mode => {
    const context = dashboardContext({ mode });

    expect(routeMouse(wheel('down'), context)).toEqual({ kind: 'scroll-overlay', delta: 3 });
    expect(routeMouse(wheel('up'), context)).toEqual({ kind: 'scroll-overlay', delta: -3 });
    expect(routeMouse(leftPress(5, 5), context)).toEqual({ kind: 'none' });
  });

  it('ignores the mouse while a line prompt or the approve prompt is open', () => {
    expect(routeMouse(leftPress(3, 3), dashboardContext({ mode: 'line' }))).toEqual({ kind: 'none' });
    expect(routeMouse(leftPress(3, 3), dashboardContext({ mode: 'confirm' }))).toEqual({ kind: 'none' });
  });

  it('folds on a press on the marker, selects beside it and moves the selection with the wheel over it', () => {
    const views = [FIRST_VIEW, taskView('T-002', { status: 'paused', dependsOn: ['T-001'] })];

    const graph = buildDashboardFrame({
      layout: dashboardLayout(SIZE),
      content: graphListContent(dashboardRows(views, true), new Set(), new Set()),
      selected: FIRST_VIEW,
    });

    const context = dashboardContext({ dashboard: graph, visible: views });

    expect(routeMouse(leftPress(7, 2), context)).toEqual({ kind: 'toggle-fold', taskId: 'T-001' });
    expect(routeMouse(leftPress(9, 2), context)).toEqual({ kind: 'select-task', taskId: 'T-001' });
    expect(routeMouse(wheel('down', 7, 2), context)).toEqual({ kind: 'move-selection', delta: 1 });
    expect(routeMouse({ kind: 'press', button: 'right', x: 7, y: 2 }, context)).toEqual({ kind: 'none' });
  });

  it('moves the dashboard selection with the wheel and selects the clicked task row', () => {
    expect(routeMouse(wheel('down'), dashboardContext())).toEqual({ kind: 'move-selection', delta: 1 });
    expect(routeMouse(leftPress(3, 3), dashboardContext())).toEqual({ kind: 'select-task', taskId: 'T-002' });
    expect(routeMouse(leftPress(3, 6), dashboardContext())).toEqual({ kind: 'none' });
  });

  it('scrolls the detail pane with the wheel and names the text row under the pointer', () => {
    const { detail } = DASHBOARD.layout;
    const first = detail.y + 1;

    expect(routeMouse(wheel('down', detail.x + 2, first), dashboardContext())).toEqual({
      kind: 'scroll-detail',
      delta: 3,
      row: 0,
    });

    expect(routeMouse(wheel('up', detail.x + 2, first + 4), dashboardContext())).toEqual({
      kind: 'scroll-detail',
      delta: -3,
      row: 4,
    });

    expect(routeMouse(leftPress(detail.x + 2, first), dashboardContext())).toEqual({ kind: 'none' });
  });

  it('names the same row of the detail pane after the divider moved', () => {
    const rowUnder = (runningLines: number) => {
      const moved = buildDashboardFrame({
        layout: dashboardLayout(SIZE, { runningLines }),
        content: flatListContent(dashboardRows(VIEWS, false)),
        selected: FIRST_VIEW,
      });

      const { x, y } = moved.layout.detail;

      return { y, command: routeMouse(wheel('down', x + 2, y + 5), dashboardContext({ dashboard: moved })) };
    };

    const before = rowUnder(0);
    const after = rowUnder(12);

    expect(after.y).not.toBe(before.y);
    expect(after.command).toEqual(before.command);
    expect(after.command).toMatchObject({ row: 4 });
  });

  it('scrolls the gate tab with the wheel over its panel, links included, and leaves it elsewhere', () => {
    const viewState: ViewState = { ...INITIAL_VIEW, tab: 'gate' };
    const frame = viewFrame(viewState);
    const { panel } = frame;

    const link = {
      x: 5,
      y: 8,
      width: 4,
      height: 1,
      target: { kind: 'link', url: 'https://x.y', linkIndex: undefined, pane: 'gate-panel' },
    } as const;

    const linked = { ...frame, regions: [...frame.regions, link] };

    expect(routeMouse(wheel('down', 5, panel.y + 1), dashboardContext({ frame }))).toEqual({
      kind: 'scroll-detail',
      delta: 3,
      row: 0,
    });

    expect(routeMouse(wheel('up', link.x, link.y), dashboardContext({ frame: linked }))).toEqual({
      kind: 'scroll-detail',
      delta: -3,
      row: link.y - panel.y - 1,
    });

    expect(routeMouse(wheel('down', 2, panel.y - 2), dashboardContext({ frame }))).toEqual({
      kind: 'view',
      state: viewState,
      openUrl: undefined,
    });
  });

  it('grabs the divider on a left press over it', () => {
    expect(routeMouse(leftPress(10, DIVIDER_Y), dashboardContext())).toEqual({
      kind: 'divider-grab',
      x: 10,
      y: DIVIDER_Y,
    });

    expect(routeMouse({ kind: 'press', button: 'right', x: 10, y: DIVIDER_Y }, dashboardContext())).toEqual({
      kind: 'none',
    });
  });

  it('ignores a drag that did not start on the divider', () => {
    expect(routeMouse(leftDrag(40, 10), dashboardContext())).toEqual({ kind: 'none' });
  });

  it('moves the divider while dragging and drops it on release or the next press', () => {
    expect(routeMouse(leftDrag(40, 10), dashboardContext({ dragging: true }))).toEqual({
      kind: 'divider-move',
      x: 40,
      y: 10,
    });

    expect(routeMouse(leftDrag(70, 25), dashboardContext({ dragging: true }))).toEqual({
      kind: 'divider-move',
      x: 70,
      y: 25,
    });

    expect(routeMouse(leftRelease(40, 10), dashboardContext({ dragging: true }))).toEqual({ kind: 'divider-drop' });
    expect(routeMouse(leftPress(3, 3), dashboardContext({ dragging: true }))).toEqual({ kind: 'divider-drop' });
    expect(routeMouse(wheel('down'), dashboardContext({ dragging: true }))).toEqual({ kind: 'none' });
  });

  it('steps the task view state from the hit target', () => {
    const frame = viewFrame(INITIAL_VIEW);

    const command = routeMouse(leftPress(12, TAB_STRIP_ROW), dashboardContext({ frame }));

    expect(command).toEqual({
      kind: 'view',
      state: { ...frame.shown, tab: 'chat', scroll: FOLLOW },
      openUrl: undefined,
    });
  });
});

describe('routeMouse while the approve prompt is open', () => {
  const ON_BRIEF: ViewState = { ...INITIAL_VIEW, tab: 'brief', focus: 'panel' };
  const ON_CONTEXT: ViewState = { ...INITIAL_VIEW, tab: 'context', focus: 'panel' };

  it.each([
    { pane: 'panel', view: 'brief', viewState: ON_BRIEF },
    { pane: 'contextReader', view: 'context', viewState: ON_CONTEXT },
  ] as const)('scrolls the file with the wheel over $pane and ignores a press there', ({ pane, view, viewState }) => {
    const frame = viewFrame(viewState);
    const { x, y } = paneBoxes(frame, view)[pane];
    const context = dashboardContext({ mode: 'confirm', frame, approvalFileShown: true });

    expect(routeMouse(wheel('down', x + 1, y + 1), context)).toEqual({
      kind: 'view',
      state: { ...frame.shown, scroll: 3 },
      openUrl: undefined,
    });

    expect(routeMouse(leftPress(x + 1, y + 1), context)).toEqual({ kind: 'none' });
  });

  it('ignores the wheel over the Context list, the header and the tab bar', () => {
    const frame = viewFrame(ON_CONTEXT);
    const list = paneBoxes(frame, 'context').contextList;
    const context = dashboardContext({ mode: 'confirm', frame, approvalFileShown: true });

    expect(routeMouse(wheel('down', list.x + 1, list.y + 1), context)).toEqual({ kind: 'none' });
    expect(routeMouse(wheel('down', 3, 0), context)).toEqual({ kind: 'none' });
    expect(routeMouse(wheel('down', 3, TAB_STRIP_ROW), context)).toEqual({ kind: 'none' });
  });

  it('ignores the wheel over the file of the pane without the keys', () => {
    const tabs = taskViewTabs(
      treeOf(['Work', row(layoutPane('brief'), layoutPane('context'))], ['Chat', layoutPane('chat')])
    );

    const frame = viewFrame(ON_BRIEF, tabs);
    const context = dashboardContext({ mode: 'confirm', frame, approvalFileShown: true });
    const reader = paneBoxes(frame, 'context').contextReader;
    const brief = paneBoxes(frame, 'brief').panel;

    expect(routeMouse(wheel('down', reader.x + 1, reader.y + 1), context)).toEqual({ kind: 'none' });
    expect(routeMouse(wheel('down', brief.x + 1, brief.y + 1), context)).toMatchObject({ kind: 'view' });
  });

  it('ignores the wheel while another file is on screen', () => {
    const frame = viewFrame(ON_BRIEF);
    const { x, y } = paneBoxes(frame, 'brief').panel;
    const context = dashboardContext({ mode: 'confirm', frame, approvalFileShown: false });

    expect(routeMouse(wheel('down', x + 1, y + 1), context)).toEqual({ kind: 'none' });
  });
});
