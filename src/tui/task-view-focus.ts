import type { HitTarget, PaneId } from './hit-regions.js';
import type { ViewKeyScope } from './key-bindings.js';
import type { MouseEvent } from './mouse-events.js';
import { clampScroll, FOLLOW, VIEW_TABS, type ScrollCard, type ViewState, type ViewTab } from './task-view-state.js';

/** show-log: the L key, which opens the Log tab at the end of the output. */
export type FocusKey = 'up' | 'down' | 'left' | 'right' | 'enter' | 'esc' | 'tab' | 'show-log';

export interface FocusContext {
  readonly fileCount: number;
  readonly linkCount: number;
  /** Lines of the scrollable text of the current tab (textTabLines length). */
  readonly lineCount: number;
  /** Visible lines of that text (viewportFor(tab, layout)). */
  readonly viewport: number;
}

export interface FocusStep {
  readonly state: ViewState;
  /** true: leave the task view for the dashboard. */
  readonly closeView: boolean;
}

/** Lines and visible rows of every pane the wheel can scroll on the current tab. */
export interface MouseContext extends FocusContext {
  readonly cards: Readonly<Record<ScrollCard, { readonly lineCount: number; readonly viewport: number }>>;
}

export interface MouseStep {
  readonly state: ViewState;
  /** Set when a left press hit a link; App passes it to LinkOpener.open. */
  readonly openUrl: string | undefined;
}

/** Lines one wheel notch scrolls. */
export const WHEEL_LINES = 3;

interface ScrollRequest {
  readonly delta: number;
  readonly lineCount: number;
  readonly viewport: number;
  /** Reaching the bottom stores FOLLOW, so new lines stay in view. */
  readonly follow: boolean;
}

function clampIndex(value: number, count: number): number {
  return Math.min(Math.max(value, 0), Math.max(count - 1, 0));
}

function scrolled(offset: number, request: ScrollRequest): number {
  const current = clampScroll(offset, request.lineCount, request.viewport);
  const next = clampScroll(current + request.delta, request.lineCount, request.viewport);
  const bottom = clampScroll(FOLLOW, request.lineCount, request.viewport);
  return request.follow && next === bottom ? FOLLOW : next;
}

function scrollText(state: ViewState, delta: number, context: FocusContext): ViewState {
  const follow = state.tab === 'chat';
  return { ...state, scroll: scrolled(state.scroll, { delta, follow, lineCount: context.lineCount, viewport: context.viewport }) };
}

function initialScroll(tab: ViewTab): number {
  return tab === 'chat' ? FOLLOW : 0;
}

function showTab(state: ViewState, tab: ViewTab): ViewState {
  return tab === state.tab ? state : { ...state, tab, scroll: initialScroll(tab) };
}

function stepTab(state: ViewState, delta: -1 | 1): ViewState {
  const index = VIEW_TABS.indexOf(state.tab);
  return showTab(state, VIEW_TABS[clampIndex(index + delta, VIEW_TABS.length)] ?? state.tab);
}

function toggleTools(state: ViewState): ViewState {
  return state.tab === 'chat' ? { ...state, toolsExpanded: !state.toolsExpanded } : state;
}

function enterPanel(state: ViewState): ViewState {
  return state.tab === 'chat' ? { ...state, focus: 'input', scroll: FOLLOW } : { ...state, focus: 'panel' };
}

function stepTabBar(state: ViewState, key: FocusKey): FocusStep {
  const keep = (next: ViewState): FocusStep => ({ state: next, closeView: false });
  switch (key) {
    case 'left':
      return keep(stepTab(state, -1));
    case 'right':
      return keep(stepTab(state, 1));
    case 'down':
    case 'enter':
      return keep(enterPanel(state));
    case 'esc':
      return { state, closeView: true };
    case 'tab':
      return keep(toggleTools(state));
    default:
      return keep(state);
  }
}

function stepOverview(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  const link = clampIndex(state.link, context.linkCount);
  if (key === 'up') return link > 0 ? { ...state, link: link - 1 } : { ...state, link, focus: 'tabs' };
  if (key === 'down') return { ...state, link: clampIndex(link + 1, context.linkCount) };
  return state;
}

function stepTextPanel(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  const current = clampScroll(state.scroll, context.lineCount, context.viewport);
  if (key === 'up') return current > 0 ? { ...state, scroll: current - 1 } : { ...state, scroll: 0, focus: 'tabs' };
  if (key === 'down') return scrollText(state, 1, context);
  return state;
}

function stepFileList(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  const file = clampIndex(state.file, context.fileCount);
  switch (key) {
    case 'up':
      return file > 0 ? { ...state, file: file - 1, scroll: 0 } : { ...state, file, focus: 'tabs' };
    case 'down':
      return { ...state, file: clampIndex(file + 1, context.fileCount), scroll: 0 };
    case 'right':
    case 'enter':
      return context.fileCount > 0 ? { ...state, file, focus: 'reader', scroll: 0 } : state;
    default:
      return state;
  }
}

function stepPanel(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  if (key === 'esc') return { ...state, focus: 'tabs' };
  switch (state.tab) {
    case 'overview':
      return stepOverview(state, key, context);
    case 'files':
      return stepFileList(state, key, context);
    default:
      return stepTextPanel(state, key, context);
  }
}

function stepReader(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  if (key === 'esc') return { ...state, focus: 'panel' };
  if (key === 'up') return scrollText(state, -1, context);
  if (key === 'down') return scrollText(state, 1, context);
  return state;
}

function stepInput(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  switch (key) {
    case 'esc':
      return { ...state, focus: 'tabs' };
    case 'up':
      return scrollText(state, -1, context);
    case 'down':
      return scrollText(state, 1, context);
    case 'tab':
      return toggleTools(state);
    default:
      return state;
  }
}

function showLog(state: ViewState): ViewState {
  return state.focus === 'input' ? state : { ...state, tab: 'log', focus: 'panel', scroll: FOLLOW };
}

/** Pure; see the transition table in plan.md. Unlisted (level, key) pairs return the state unchanged. */
export function stepFocus(state: ViewState, key: FocusKey, context: FocusContext): FocusStep {
  if (key === 'show-log') return { state: showLog(state), closeView: false };
  switch (state.focus) {
    case 'tabs':
      return stepTabBar(state, key);
    case 'panel':
      return { state: stepPanel(state, key, context), closeView: false };
    case 'reader':
      return { state: stepReader(state, key, context), closeView: false };
    case 'input':
      return { state: stepInput(state, key, context), closeView: false };
  }
}

/** The key scope of the focused level. */
export function viewKeyScope(state: Pick<ViewState, 'tab' | 'focus'>): ViewKeyScope {
  switch (state.focus) {
    case 'tabs':
      return 'tabs';
    case 'reader':
      return 'reader';
    case 'input':
      return 'input';
    case 'panel':
      if (state.tab === 'overview') return 'overview';
      return state.tab === 'files' ? 'files' : 'text';
  }
}

const CARD_OF_PANE: Partial<Record<PaneId, ScrollCard>> = {
  'overview-brief': 'brief',
  'overview-decisions': 'decisions',
  'overview-live-chat': 'liveChat',
};

const PANE_FOCUS: Partial<Record<PaneId, ViewState['focus']>> = {
  text: 'panel',
  'files-reader': 'reader',
  'chat-history': 'input',
  'chat-input': 'input',
  'overview-brief': 'panel',
  'overview-artifacts': 'panel',
  'overview-decisions': 'panel',
  'overview-live-chat': 'panel',
};

function wheelCard(state: ViewState, card: ScrollCard, request: { delta: number; context: MouseContext }): ViewState {
  const { lineCount, viewport } = request.context.cards[card];
  const delta = request.delta * WHEEL_LINES;
  const offset = scrolled(state.cardScroll[card], { delta, lineCount, viewport, follow: card === 'liveChat' });
  return { ...state, cardScroll: { ...state.cardScroll, [card]: offset } };
}

function wheelPane(state: ViewState, pane: PaneId, request: { delta: number; context: MouseContext }): ViewState {
  const { delta, context } = request;
  const card = CARD_OF_PANE[pane];
  if (card !== undefined) return wheelCard(state, card, request);
  switch (pane) {
    case 'text':
    case 'chat-history':
    case 'files-reader':
      return scrollText(state, delta * WHEEL_LINES, context);
    case 'overview-artifacts':
      return { ...state, link: clampIndex(clampIndex(state.link, context.linkCount) + delta, context.linkCount) };
    case 'files-list':
      return { ...state, file: clampIndex(clampIndex(state.file, context.fileCount) + delta, context.fileCount), scroll: 0 };
    default:
      return state;
  }
}

function pressPane(state: ViewState, target: Extract<HitTarget, { kind: 'pane' }>): ViewState {
  if (target.pane === 'files-list') {
    return target.row === undefined
      ? { ...state, focus: 'panel' }
      : { ...state, focus: 'panel', file: target.row, scroll: 0 };
  }
  const focus = PANE_FOCUS[target.pane];
  return focus === undefined ? state : { ...state, focus };
}

function press(state: ViewState, target: HitTarget): MouseStep {
  switch (target.kind) {
    case 'tab':
      return { state: { ...showTab(state, target.tab), focus: 'tabs' }, openUrl: undefined };
    case 'pane':
      return { state: pressPane(state, target), openUrl: undefined };
    case 'link': {
      const selected = target.linkIndex === undefined ? state : { ...state, link: target.linkIndex, focus: 'panel' as const };
      return { state: selected, openUrl: target.url };
    }
  }
}

/** Pure; see the mouse table in plan.md. A target of undefined, or a release, returns the state unchanged. */
export function stepMouse(
  state: ViewState,
  input: { readonly event: MouseEvent; readonly target: HitTarget | undefined },
  context: MouseContext,
): MouseStep {
  const { event, target } = input;
  if (target === undefined) return { state, openUrl: undefined };
  if (event.kind === 'wheel') {
    const pane = target.kind === 'pane' ? target.pane : undefined;
    const delta = event.button === 'up' ? -1 : 1;
    return { state: pane === undefined ? state : wheelPane(state, pane, { delta, context }), openUrl: undefined };
  }
  if (event.kind === 'press' && event.button === 'left') return press(state, target);
  return { state, openUrl: undefined };
}
