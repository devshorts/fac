import type { TaskView } from '../engine/engine-contracts.js';
import type { ModeKind } from './app-mode.js';
import type { ViewState } from './task-view/task-view-state.js';
import type { MouseEvent } from './terminal/mouse-events.js';
import type { DashboardFrame, ViewFrame } from './view-frame.js';

import { type HitTarget, hitTest, viewOfPane } from './hit-regions.js';
import { type Box, PANEL_BODY_TOP } from './screen-layout.js';
import { stepMouse, WHEEL_LINES } from './task-view/task-view-focus.js';

type DividerCommand =
  /** A left press on the dashboard divider. */
  | { readonly kind: 'divider-grab'; readonly x: number; readonly y: number }
  /** The pointer moved with the divider grabbed. */
  | { readonly kind: 'divider-move'; readonly x: number; readonly y: number }
  | { readonly kind: 'divider-drop' };

/** What App does with one mouse event. */
export type MouseCommand =
  | { readonly kind: 'none' }
  | { readonly kind: 'scroll-help'; readonly delta: number }
  | { readonly kind: 'close-help' }
  /** The wheel turned over the open graph or decisions overlay; delta in lines. */
  | { readonly kind: 'scroll-overlay'; readonly delta: number }
  | { readonly kind: 'move-selection'; readonly delta: -1 | 1 }
  /** The wheel turned over the detail pane or the gate tab's panel; delta in lines. row: 0 is the pane's first text row. */
  | { readonly kind: 'scroll-detail'; readonly delta: number; readonly row: number }
  | { readonly kind: 'select-task'; readonly taskId: string }
  /** A left press on the fold marker of a task's row. */
  | { readonly kind: 'toggle-fold'; readonly taskId: string }
  | { readonly kind: 'view'; readonly state: ViewState; readonly openUrl: string | undefined }
  | DividerCommand;

export interface MouseRouteContext {
  /** 'line', 'layout-request' and 'search' ignore the mouse; 'confirm' takes only the wheel over the file the prompt opened. */
  readonly mode: ModeKind;
  /** The task view frame; undefined on the dashboard. */
  readonly frame: Pick<ViewFrame, 'focus' | 'panel' | 'regions' | 'shown'> | undefined;
  readonly dashboard: Pick<DashboardFrame, 'layout' | 'regions'>;
  /** Dashboard tasks in list order. */
  readonly visible: readonly TaskView[];
  /** The dashboard divider is grabbed. */
  readonly dragging: boolean;
  /** The approve prompt is open and the file it opened is on screen. */
  readonly approvalFileShown: boolean;
}

const NONE: MouseCommand = { kind: 'none' };

function wheelDelta(event: Extract<MouseEvent, { kind: 'wheel' }>): -1 | 1 {
  return event.button === 'up' ? -1 : 1;
}

function scrollDetail(event: Extract<MouseEvent, { kind: 'wheel' }>, pane: Box): MouseCommand {
  return { kind: 'scroll-detail', delta: wheelDelta(event) * WHEEL_LINES, row: event.y - pane.y - PANEL_BODY_TOP };
}

function routeHelp(event: MouseEvent): MouseCommand {
  if (event.kind === 'wheel') {
    return { kind: 'scroll-help', delta: wheelDelta(event) * WHEEL_LINES };
  }

  return event.kind === 'press' ? { kind: 'close-help' } : NONE;
}

/**
 * While dragging, a press also drops: the release is lost when the pointer leaves the terminal, and the next
 * press must not leave the divider stuck to the pointer.
 */
function routeDrag(event: MouseEvent): MouseCommand {
  if (event.kind === 'drag' && event.button === 'left') {
    return { kind: 'divider-move', x: event.x, y: event.y };
  }
  if (event.kind === 'release' || event.kind === 'press') {
    return { kind: 'divider-drop' };
  }

  return NONE;
}

function routeDashboard(event: MouseEvent, context: MouseRouteContext): MouseCommand {
  if (context.dragging) {
    return routeDrag(event);
  }
  const target = hitTest(context.dashboard.regions, event);
  if (target?.kind === 'divider' && event.kind === 'press' && event.button === 'left') {
    return { kind: 'divider-grab', x: event.x, y: event.y };
  }
  if (target?.kind === 'pane' && target.pane === 'dashboard-detail' && event.kind === 'wheel') {
    return scrollDetail(event, context.dashboard.layout.detail);
  }
  if (target?.kind !== 'pane' || target.pane !== 'dashboard-list') {
    return NONE;
  }
  if (event.kind === 'wheel') {
    return { kind: 'move-selection', delta: wheelDelta(event) };
  }
  const clicked = target.row === undefined ? undefined : context.visible[target.row];
  if (event.kind === 'press' && event.button === 'left' && clicked !== undefined) {
    return { kind: target.fold === true ? 'toggle-fold' : 'select-task', taskId: clicked.task.id };
  }

  return NONE;
}

/** The pane whose text the approve prompt scrolls: the Brief text or the Context reader, whichever view has the keys. */
function isApprovalText(target: HitTarget | undefined, { tab }: ViewState): boolean {
  if (target?.kind !== 'pane' || (target.pane !== 'brief-text' && target.pane !== 'context-reader')) {
    return false;
  }

  return viewOfPane(target.pane) === tab;
}

/** On the pane under the tab strip or a link in it. */
function isInPanel(target: HitTarget | undefined): boolean {
  return target?.kind === 'pane' || target?.kind === 'link';
}

function routeApproval(event: MouseEvent, { frame, approvalFileShown }: MouseRouteContext): MouseCommand {
  if (!approvalFileShown || frame === undefined || event.kind !== 'wheel') {
    return NONE;
  }
  const target = hitTest(frame.regions, event);
  if (!isApprovalText(target, frame.shown)) {
    return NONE;
  }

  return { kind: 'view', state: stepMouse(frame.shown, { event, target }, frame.focus).state, openUrl: undefined };
}

function routeView(event: MouseEvent, frame: NonNullable<MouseRouteContext['frame']>): MouseCommand {
  const target = hitTest(frame.regions, event);
  if (event.kind === 'wheel' && frame.shown.tab === 'gate' && isInPanel(target)) {
    return scrollDetail(event, frame.panel);
  }
  const step = stepMouse(frame.shown, { event, target }, frame.focus);

  return { kind: 'view', state: step.state, openUrl: step.openUrl };
}

/** Pure: maps a mouse event to the command for the current mode and screen. */
export function routeMouse(event: MouseEvent, context: MouseRouteContext): MouseCommand {
  if (context.mode === 'help') {
    return routeHelp(event);
  }
  if (context.mode === 'graph' || context.mode === 'decisions') {
    return event.kind === 'wheel' ? { kind: 'scroll-overlay', delta: wheelDelta(event) * WHEEL_LINES } : NONE;
  }
  if (context.mode === 'confirm') {
    return routeApproval(event, context);
  }
  if (context.mode !== 'browse') {
    return NONE;
  }

  return context.frame === undefined ? routeDashboard(event, context) : routeView(event, context.frame);
}
