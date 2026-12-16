import { describe, expect, it } from 'vitest';

import type { MouseEvent } from './terminal/mouse-events.js';

import { taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { dashboardRows } from '../views/task-order.js';
import { type MouseRouteContext, routeMouse } from './mouse-routing.js';
import { StageBarsView } from './task-view/stage-bars-view.js';
import { buildTaskViewModel } from './task-view/task-view-model.js';
import { FOLLOW, INITIAL_VIEW } from './task-view/task-view-state.js';
import { buildDashboardFrame, buildViewFrame } from './view-frame.js';

const SIZE = { columns: 80, rows: 30 };
const FIRST_VIEW = taskView('T-001', { status: 'paused' });
const VIEWS = [FIRST_VIEW, taskView('T-002', { status: 'paused' })];

const DASHBOARD = buildDashboardFrame({
  size: SIZE,
  rows: dashboardRows(VIEWS, false),
  selected: VIEWS[0],
  split: { ratio: undefined, runningLines: 0 },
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
  return { mode: 'browse', frame: undefined, dashboard: DASHBOARD, visible: VIEWS, dragging: false, ...overrides };
}

describe('routeMouse', () => {
  it.each([
    { name: 'wheel up scrolls the help back', event: wheel('up'), expected: { kind: 'scroll-help', delta: -3 } },
    { name: 'wheel down scrolls the help on', event: wheel('down'), expected: { kind: 'scroll-help', delta: 3 } },
    { name: 'a press closes the help', event: leftPress(5, 5), expected: { kind: 'close-help' } },
  ])('help: $name', ({ event, expected }) => {
    expect(routeMouse(event, dashboardContext({ mode: 'help' }))).toEqual(expected);
  });

  it('scrolls the graph with the wheel and ignores presses on it', () => {
    expect(routeMouse(wheel('down'), dashboardContext({ mode: 'graph' }))).toEqual({ kind: 'scroll-graph', delta: 3 });
    expect(routeMouse(leftPress(5, 5), dashboardContext({ mode: 'graph' }))).toEqual({ kind: 'none' });
  });

  it('scrolls the decisions with the wheel and ignores presses on them', () => {
    const context = dashboardContext({ mode: 'decisions' });

    expect(routeMouse(wheel('down'), context)).toEqual({ kind: 'scroll-decisions', delta: 3 });
    expect(routeMouse(wheel('up'), context)).toEqual({ kind: 'scroll-decisions', delta: -3 });
    expect(routeMouse(leftPress(5, 5), context)).toEqual({ kind: 'none' });
  });

  it('ignores the mouse while a line prompt or the approve prompt is open', () => {
    expect(routeMouse(leftPress(3, 3), dashboardContext({ mode: 'line' }))).toEqual({ kind: 'none' });
    expect(routeMouse(leftPress(3, 3), dashboardContext({ mode: 'confirm' }))).toEqual({ kind: 'none' });
  });

  it('moves the dashboard selection with the wheel and selects the clicked task row', () => {
    expect(routeMouse(wheel('down'), dashboardContext())).toEqual({ kind: 'move-selection', delta: 1 });
    expect(routeMouse(leftPress(3, 3), dashboardContext())).toEqual({ kind: 'select-task', taskId: 'T-002' });
    expect(routeMouse(leftPress(3, 6), dashboardContext())).toEqual({ kind: 'none' });
  });

  it('scrolls the detail pane with the wheel', () => {
    const { detail } = DASHBOARD.layout;

    expect(routeMouse(wheel('down', detail.x + 2, detail.y + 1), dashboardContext())).toEqual({
      kind: 'scroll-detail',
      delta: 3,
    });

    expect(routeMouse(wheel('up', detail.x + 2, detail.y + 1), dashboardContext())).toEqual({
      kind: 'scroll-detail',
      delta: -3,
    });

    expect(routeMouse(leftPress(detail.x + 2, detail.y + 1), dashboardContext())).toEqual({ kind: 'none' });
  });

  it('grabs the divider on a left press over it', () => {
    expect(routeMouse(leftPress(10, DIVIDER_Y), dashboardContext())).toEqual({ kind: 'divider-grab', y: DIVIDER_Y });

    expect(routeMouse({ kind: 'press', button: 'right', x: 10, y: DIVIDER_Y }, dashboardContext())).toEqual({
      kind: 'none',
    });
  });

  it('ignores a drag that did not start on the divider', () => {
    expect(routeMouse(leftDrag(40, 10), dashboardContext())).toEqual({ kind: 'none' });
  });

  it('moves the divider while dragging and drops it on release or the next press', () => {
    expect(routeMouse(leftDrag(40, 10), dashboardContext({ dragging: true }))).toEqual({ kind: 'divider-move', y: 10 });
    expect(routeMouse(leftDrag(70, 25), dashboardContext({ dragging: true }))).toEqual({ kind: 'divider-move', y: 25 });
    expect(routeMouse(leftRelease(40, 10), dashboardContext({ dragging: true }))).toEqual({ kind: 'divider-drop' });
    expect(routeMouse(leftPress(3, 3), dashboardContext({ dragging: true }))).toEqual({ kind: 'divider-drop' });
    expect(routeMouse(wheel('down'), dashboardContext({ dragging: true }))).toEqual({ kind: 'none' });
  });

  it('steps the task view state from the hit target', () => {
    const model = buildTaskViewModel({
      view: FIRST_VIEW,
      config: tuiTestConfig(),
      files: [],
      events: [],
      runChats: [],
      runLogLinks: [],
      taskDir: '/t',
    });

    const frame = buildViewFrame({
      data: { model, files: [] },
      detail: { resumeCommand: undefined, files: [], logTitle: 'Log', logLines: [] },
      viewState: INITIAL_VIEW,
      files: undefined,
      size: SIZE,
      now: new Date('2026-01-01T12:00:00.000Z'),
      timelineView: new StageBarsView(),
      changes: undefined,
    });

    const command = routeMouse(leftPress(12, frame.layout.headerRows), dashboardContext({ frame }));

    expect(command).toEqual({
      kind: 'view',
      state: { ...frame.shown, tab: 'chat', scroll: FOLLOW },
      openUrl: undefined,
    });
  });
});
