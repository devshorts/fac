import type { ViewKeyScope } from '../key-bindings.js';
import type { MouseEvent } from '../terminal/mouse-events.js';
import type { DiffWindow } from './files/hunk-selection.js';
import type { CardIds, TaskViewTabs } from './task-view-tabs.js';

import { clampIndex } from '../clamp.js';
import { CARD_OF_PANE, type HitTarget, isOverviewPane, type OverviewPaneId, type PaneId } from '../hit-regions.js';
import { followHunk, selectChange } from './files/files-transitions.js';
import { OVERVIEW_CARD_SPECS, type OverviewCard } from './overview-card-specs.js';
import { clampScroll, FOLLOW, type ViewState, type ViewTab } from './task-view-state.js';
import { holdsView, shownCards, shownTabIndex, showTab } from './task-view-tabs.js';

/** show-log opens the Log view at the end of the output. */
export type FocusKey = 'down' | 'esc' | 'left' | 'next-card' | 'prev-card' | 'right' | 'show-log' | 'tab' | 'up';

/** Lines and visible rows of an Overview card, and the first line it shows. */
export interface CardSize {
  readonly lineCount: number;
  readonly viewport: number;
  readonly scroll: number;
}

/** lineCount: lines of the scrollable text of the current tab. viewport: its visible lines (viewportFor(tab, layout)). */
export interface FocusContext extends DiffWindow {
  readonly tabs: TaskViewTabs;
  readonly fileCount: number;
  /** Paths of the changed files in list order; empty on every tab but Files. */
  readonly changePaths: readonly string[];
  readonly linkCount: number;
  readonly cards: Readonly<Record<OverviewCard, CardSize>>;
}

export interface FocusStep {
  readonly state: ViewState;
  /** true: leave the task view for the dashboard. */
  readonly closeView: boolean;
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

function scrolled(offset: number, request: ScrollRequest): number {
  const current = clampScroll(offset, request.lineCount, request.viewport);
  const next = clampScroll(current + request.delta, request.lineCount, request.viewport);
  const bottom = clampScroll(FOLLOW, request.lineCount, request.viewport);

  return request.follow && next === bottom ? FOLLOW : next;
}

/** Scrolls the current tab's text by `delta` lines; the focus stays where it is. */
export function scrollText(state: ViewState, delta: number, context: FocusContext): ViewState {
  const follow = state.tab === 'chat';
  const scroll = scrolled(state.scroll, { delta, follow, lineCount: context.lineCount, viewport: context.viewport });

  return state.tab === 'files' ? followHunk({ ...state, scroll }, context) : { ...state, scroll };
}

function stepTab(state: ViewState, delta: -1 | 1, tabs: TaskViewTabs): ViewState {
  const index = shownTabIndex(tabs, state) ?? 0;

  return showTab(state, tabs, clampIndex(index + delta, tabs.length));
}

function toggleTools(state: ViewState): ViewState {
  return state.tab === 'chat' ? { ...state, toolsExpanded: !state.toolsExpanded } : state;
}

function focusCard(state: ViewState, card: OverviewCard): ViewState {
  return { ...state, focus: 'panel', card };
}

function enterPanel(state: ViewState, tabs: TaskViewTabs): ViewState {
  switch (state.tab) {
    case 'overview':
      return focusCard(state, shownCards(tabs, state)?.cards[0] ?? state.card);
    case 'chat':
      return { ...state, focus: 'input', scroll: FOLLOW };
    case 'brief':
    case 'context':
    case 'files':
    case 'log':
      return { ...state, focus: 'panel' };
  }
}

function stepTabBar(state: ViewState, key: FocusKey, tabs: TaskViewTabs): FocusStep {
  const keep = (next: ViewState): FocusStep => ({ state: next, closeView: false });
  switch (key) {
    case 'left':
      return keep(stepTab(state, -1, tabs));
    case 'right':
      return keep(stepTab(state, 1, tabs));
    case 'down':
      return keep(enterPanel(state, tabs));
    case 'esc':
      return { state, closeView: true };
    case 'tab':
      return keep(toggleTools(state));
    case 'next-card':
    case 'prev-card':
    case 'show-log':
    case 'up':
      return keep(state);
  }
}

const FOLLOWING_CARDS: ReadonlySet<OverviewCard> = new Set(
  OVERVIEW_CARD_SPECS.filter(({ follows }) => follows).map(({ id }) => id)
);

function moveLink(state: ViewState, delta: -1 | 1, linkCount: number): ViewState {
  return { ...state, link: clampIndex(clampIndex(state.link, linkCount) + delta, linkCount) };
}

/** Links with links moves its selection one link; every other card scrolls `lines` lines from the first it shows. */
function moveInCard(
  state: ViewState,
  card: OverviewCard,
  request: { readonly delta: -1 | 1; readonly lines: number; readonly context: FocusContext }
): ViewState {
  const { delta, lines, context } = request;
  if (card === 'links' && context.linkCount > 0) {
    return moveLink(state, delta, context.linkCount);
  }
  const follow = FOLLOWING_CARDS.has(card);
  const { scroll, ...size } = context.cards[card];
  const offset = scrolled(scroll, { ...size, delta: delta * lines, follow });

  return { ...state, cardScroll: { ...state.cardScroll, [card]: offset } };
}

function stepCard(state: ViewState, delta: -1 | 1, cards: CardIds): ViewState {
  const index = (cards.indexOf(state.card) + delta + cards.length) % cards.length;

  return { ...state, card: cards[index] ?? state.card };
}

function stepOverview(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  const { cards } = shownCards(context.tabs, state) ?? { cards: [state.card] };
  switch (key) {
    case 'up':
      return moveInCard(state, state.card, { delta: -1, lines: 1, context });
    case 'down':
      return moveInCard(state, state.card, { delta: 1, lines: 1, context });
    case 'next-card':
      return stepCard(state, 1, cards);
    case 'prev-card':
      return stepCard(state, -1, cards);
    case 'esc':
    case 'left':
    case 'right':
    case 'show-log':
    case 'tab':
      return state;
  }
}

function stepTextPanel(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  const current = clampScroll(state.scroll, context.lineCount, context.viewport);
  if (key === 'up') {
    return current > 0 ? { ...state, scroll: current - 1 } : { ...state, scroll: 0, focus: 'tabs' };
  }
  if (key === 'down') {
    return scrollText(state, 1, context);
  }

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
      return context.fileCount > 0 ? { ...state, file, focus: 'reader', scroll: 0 } : state;
    case 'esc':
    case 'left':
    case 'next-card':
    case 'prev-card':
    case 'show-log':
    case 'tab':
      return state;
  }
}

function stepChangeList(state: ViewState, key: FocusKey, { changePaths }: FocusContext): ViewState {
  switch (key) {
    case 'up':
      return state.change > 0 ? selectChange(state, state.change - 1, changePaths) : { ...state, focus: 'tabs' };
    case 'down':
      return selectChange(state, state.change + 1, changePaths);
    case 'right':
      return changePaths.length > 0 ? { ...state, focus: 'reader' } : state;
    case 'esc':
    case 'left':
    case 'next-card':
    case 'prev-card':
    case 'show-log':
    case 'tab':
      return state;
  }
}

function stepPanel(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  if (key === 'esc') {
    return { ...state, focus: 'tabs' };
  }
  switch (state.tab) {
    case 'overview':
      return stepOverview(state, key, context);
    case 'context':
      return stepFileList(state, key, context);
    case 'files':
      return stepChangeList(state, key, context);
    case 'brief':
    case 'chat':
    case 'log':
      return stepTextPanel(state, key, context);
  }
}

function stepReader(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  if (key === 'esc') {
    return { ...state, focus: 'panel' };
  }
  if (key === 'up') {
    return scrollText(state, -1, context);
  }
  if (key === 'down') {
    return scrollText(state, 1, context);
  }

  return state;
}

function stepInput(state: ViewState, key: FocusKey, context: FocusContext): ViewState {
  if (state.tab === 'files') {
    return key === 'esc' ? { ...state, focus: 'panel' } : state;
  }
  switch (key) {
    case 'esc':
      return { ...state, focus: 'tabs' };
    case 'up':
      return scrollText(state, -1, context);
    case 'down':
      return scrollText(state, 1, context);
    case 'tab':
      return toggleTools(state);
    case 'left':
    case 'next-card':
    case 'prev-card':
    case 'right':
    case 'show-log':
      return state;
  }
}

function showLog(state: ViewState, tabs: TaskViewTabs): ViewState {
  return state.focus === 'input' || !holdsView(tabs, 'log')
    ? state
    : { ...state, tab: 'log', focus: 'panel', scroll: FOLLOW };
}

/** Pure; see the transition table in plan.md. Unlisted (level, key) pairs return the state unchanged. */
export function stepFocus(state: ViewState, key: FocusKey, context: FocusContext): FocusStep {
  if (key === 'show-log') {
    return { state: showLog(state, context.tabs), closeView: false };
  }
  switch (state.focus) {
    case 'tabs':
      return stepTabBar(state, key, context.tabs);
    case 'panel':
      return { state: stepPanel(state, key, context), closeView: false };
    case 'reader':
      return { state: stepReader(state, key, context), closeView: false };
    case 'input':
      return { state: stepInput(state, key, context), closeView: false };
  }
}

const PANEL_SCOPES: Readonly<Record<ViewTab, ViewKeyScope>> = {
  overview: 'overview',
  chat: 'text',
  brief: 'text',
  context: 'context',
  files: 'files',
  log: 'text',
};

/** The key scope of the focused level. */
export function viewKeyScope(state: Pick<ViewState, 'focus' | 'tab'>): ViewKeyScope {
  switch (state.focus) {
    case 'tabs':
      return 'tabs';
    case 'reader':
      return state.tab === 'files' ? 'diff' : 'reader';
    case 'input':
      return state.tab === 'files' ? 'files-input' : 'input';
    case 'panel':
      return PANEL_SCOPES[state.tab];
  }
}

const PANE_FOCUS: Partial<Record<PaneId, ViewState['focus']>> = {
  text: 'panel',
  'context-reader': 'reader',
  'chat-history': 'input',
  'chat-input': 'input',
  'files-input': 'input',
};

interface WheelRequest {
  readonly delta: -1 | 1;
  readonly context: FocusContext;
}

function wheelPane(
  state: ViewState,
  pane: Exclude<PaneId, OverviewPaneId>,
  { delta, context }: WheelRequest
): ViewState {
  switch (pane) {
    case 'text':
    case 'chat-history':
    case 'context-reader':
    case 'files-diff':
      return scrollText(state, delta * WHEEL_LINES, context);
    case 'context-list':
      return {
        ...state,
        file: clampIndex(clampIndex(state.file, context.fileCount) + delta, context.fileCount),
        scroll: 0,
      };
    case 'files-list':
      return selectChange(state, state.change + delta, context.changePaths);
    case 'chat-input':
    case 'dashboard-detail':
    case 'dashboard-list':
    case 'files-input':
      return state;
  }
}

/** The Overview card under the pointer. */
function cardOf(target: HitTarget): OverviewCard | undefined {
  if (target.kind === 'link') {
    return target.card;
  }

  return target.kind === 'pane' ? CARD_OF_PANE[target.pane] : undefined;
}

function wheel(state: ViewState, target: HitTarget, request: WheelRequest): ViewState {
  const card = cardOf(target);
  if (card !== undefined) {
    return moveInCard(state, card, { ...request, lines: WHEEL_LINES });
  }

  return target.kind === 'pane' && !isOverviewPane(target.pane) ? wheelPane(state, target.pane, request) : state;
}

function pressFilesPane(
  state: ViewState,
  pane: 'files-diff' | 'files-list',
  request: { row: number | undefined; context: FocusContext }
): ViewState {
  const { row, context } = request;
  if (pane === 'files-list') {
    return { ...selectChange(state, row ?? state.change, context.changePaths), focus: 'panel' };
  }

  return context.changePaths.length === 0 ? state : { ...state, focus: 'reader', hunk: row ?? state.hunk };
}

function pressPane(state: ViewState, target: Extract<HitTarget, { kind: 'pane' }>, context: FocusContext): ViewState {
  if (target.pane === 'files-list' || target.pane === 'files-diff') {
    return pressFilesPane(state, target.pane, { row: target.row, context });
  }
  if (target.pane === 'context-list') {
    return target.row === undefined
      ? { ...state, focus: 'panel' }
      : { ...state, focus: 'panel', file: target.row, scroll: 0 };
  }
  const focus = PANE_FOCUS[target.pane];

  return focus === undefined ? state : { ...state, focus };
}

function press(state: ViewState, target: HitTarget, context: FocusContext): MouseStep {
  const card = cardOf(target);
  const focused = card === undefined ? state : focusCard(state, card);
  switch (target.kind) {
    case 'tab':
      return { state: { ...showTab(state, context.tabs, target.tab), focus: 'tabs' }, openUrl: undefined };
    case 'pane':
      return { state: pressPane(focused, target, context), openUrl: undefined };
    case 'link':
      return { state: { ...focused, link: target.linkIndex ?? state.link }, openUrl: target.url };
    case 'divider':
      return { state, openUrl: undefined };
  }
}

/** Pure; see the mouse table in plan.md. A target of undefined, or a release, returns the state unchanged. */
export function stepMouse(
  state: ViewState,
  input: { readonly event: MouseEvent; readonly target: HitTarget | undefined },
  context: FocusContext
): MouseStep {
  const { event, target } = input;
  if (target === undefined) {
    return { state, openUrl: undefined };
  }
  if (event.kind === 'wheel') {
    const delta = event.button === 'up' ? -1 : 1;

    return { state: wheel(state, target, { delta, context }), openUrl: undefined };
  }
  if (event.kind === 'press' && event.button === 'left') {
    return press(state, target, context);
  }

  return { state, openUrl: undefined };
}
