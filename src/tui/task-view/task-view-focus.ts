import type { GatePanelFocus } from '../gate-panel/gate-panel-state.js';
import type { ViewKeyScope } from '../key-bindings.js';
import type { MouseEvent } from '../terminal/mouse-events.js';
import type { DiffWindow } from './files/hunk-selection.js';
import type { CardIds, TaskViewTabs } from './task-view-tabs.js';

import { clampIndex } from '../clamp.js';
import {
  CARD_OF_PANE,
  type HitTarget,
  isOverviewPane,
  type OverviewPaneId,
  type PaneId,
  viewOfPane,
} from '../hit-regions.js';
import { type ChangeTreeRow, cursorIndex } from './files/change-tree.js';
import { followHunk, searchChanges, selectHunk, selectRow, toggleFolder } from './files/files-transitions.js';
import { OVERVIEW_CARD_SPECS, type OverviewCard } from './overview-card-specs.js';
import { activateView, ENTRY_FOCUS, paneState, withPaneState } from './task-view-panes.js';
import { clampScroll, FOLLOW, type SingleView, type ViewState, type ViewTab } from './task-view-state.js';
import { shownCards, shownTab, shownTabIndex, showTab, showView, stepPane, tabHoldsView } from './task-view-tabs.js';

/**
 * show-log opens the Log view at the end of the output; show-timing opens the Timing view at the top. next-pane and
 * prev-pane do nothing on a tab with one pane.
 */
export type FocusKey =
  | 'down'
  | 'esc'
  | 'left'
  | 'next-card'
  | 'next-pane'
  | 'prev-card'
  | 'prev-pane'
  | 'right'
  | 'show-log'
  | 'show-timing'
  | 'tab'
  | 'up';

/** The keys whose effect depends on the focus level. */
type LevelKey = Exclude<FocusKey, 'next-pane' | 'prev-pane' | 'show-log' | 'show-timing'>;

/** Lines and visible rows of an Overview card, and the first line it shows. */
export interface CardSize {
  readonly lineCount: number;
  readonly viewport: number;
  readonly scroll: number;
}

/** Lines of a view's scrollable text, and its visible lines (viewportFor(view, layout)). */
export interface TextWindow {
  readonly lineCount: number;
  readonly viewport: number;
}

/** lineCount and viewport are those of the view with the keys. */
export interface FocusContext extends DiffWindow {
  readonly tabs: TaskViewTabs;
  /** The other views on screen. */
  readonly others: Readonly<Partial<Record<SingleView, TextWindow>>>;
  readonly fileCount: number;
  /** Rows of the changed-file tree; empty while Files is off screen. */
  readonly changeRows: readonly ChangeTreeRow[];
  /** Changed files before any filter. */
  readonly changeCount: number;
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

/** Scrolls the text of the view with the keys by `delta` lines; the focus stays where it is. */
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
  return { ...state, toolsExpanded: !state.toolsExpanded };
}

function focusCard(state: ViewState, card: OverviewCard): ViewState {
  return { ...activateView(state, 'overview'), focus: 'panel', card };
}

function hasSeveralPanes(state: ViewState, tabs: TaskViewTabs): boolean {
  return (shownTab(tabs, state)?.panes.length ?? 0) > 1;
}

function showsChat(state: ViewState, tabs: TaskViewTabs): boolean {
  const tab = shownTab(tabs, state);

  return tab !== undefined && tabHoldsView(tab, 'chat');
}

function enterPanel(state: ViewState, tabs: TaskViewTabs): ViewState {
  switch (state.tab) {
    case 'overview':
      return focusCard(state, shownCards(tabs, state)?.cards[0] ?? state.card);
    case 'chat':
      return { ...state, focus: ENTRY_FOCUS.chat, scroll: FOLLOW };
    case 'brief':
    case 'context':
    case 'files':
    case 'gate':
    case 'log':
    case 'timing':
      return { ...state, focus: ENTRY_FOCUS[state.tab] };
  }
}

function stepTabBar(state: ViewState, key: LevelKey, tabs: TaskViewTabs): FocusStep {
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
      return keep(showsChat(state, tabs) ? toggleTools(state) : state);
    case 'next-card':
    case 'prev-card':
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

/** Past the first or last card the keys go to the pane beside the cards; in a tab of cards only they wrap. */
function stepCard(
  state: ViewState,
  delta: -1 | 1,
  { cards, tabs }: { readonly cards: CardIds; readonly tabs: TaskViewTabs }
): ViewState {
  const index = cards.indexOf(state.card) + delta;
  const isPastEnd = index < 0 || index >= cards.length;
  if (isPastEnd && hasSeveralPanes(state, tabs)) {
    return stepPane(state, delta, tabs);
  }

  return { ...state, card: cards.at(index % cards.length) ?? state.card };
}

function stepOverview(state: ViewState, key: LevelKey, context: FocusContext): ViewState {
  const { cards } = shownCards(context.tabs, state) ?? { cards: [state.card] };
  switch (key) {
    case 'up':
      return moveInCard(state, state.card, { delta: -1, lines: 1, context });
    case 'down':
      return moveInCard(state, state.card, { delta: 1, lines: 1, context });
    case 'next-card':
      return stepCard(state, 1, { cards, tabs: context.tabs });
    case 'prev-card':
      return stepCard(state, -1, { cards, tabs: context.tabs });
    case 'esc':
    case 'left':
    case 'right':
    case 'tab':
      return state;
  }
}

function stepTextPanel(state: ViewState, key: LevelKey, context: FocusContext): ViewState {
  const current = clampScroll(state.scroll, context.lineCount, context.viewport);
  if (key === 'up') {
    return current > 0 ? { ...state, scroll: current - 1 } : { ...state, scroll: 0, focus: 'tabs' };
  }
  if (key === 'down') {
    return scrollText(state, 1, context);
  }

  return state;
}

function stepFileList(state: ViewState, key: LevelKey, context: FocusContext): ViewState {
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
    case 'tab':
      return state;
  }
}

/** Moves the cursor of the changed-file tree; it stays at the first and the last row. */
function moveChangeCursor(state: ViewState, delta: -1 | 1, rows: readonly ChangeTreeRow[]): ViewState {
  const row = rows[clampIndex((cursorIndex(rows, state) ?? 0) + delta, rows.length)];

  return row === undefined ? state : selectRow(state, row);
}

/** Opens the diff of a file, expands a collapsed folder, or steps into an expanded one. */
function enterChangeRow(state: ViewState, rows: readonly ChangeTreeRow[]): ViewState {
  const row = rows[cursorIndex(rows, state) ?? 0];
  if (row === undefined) {
    return state;
  }
  if (row.kind === 'file') {
    return { ...state, focus: 'reader' };
  }

  return row.collapsed ? toggleFolder(state, row.path) : moveChangeCursor(state, 1, rows);
}

function stepChangeList(state: ViewState, key: LevelKey, { changeRows }: FocusContext): ViewState {
  switch (key) {
    case 'up':
      return (cursorIndex(changeRows, state) ?? 0) > 0
        ? moveChangeCursor(state, -1, changeRows)
        : { ...state, focus: 'tabs' };
    case 'down':
      return moveChangeCursor(state, 1, changeRows);
    case 'right':
      return enterChangeRow(state, changeRows);
    case 'esc':
    case 'left':
    case 'next-card':
    case 'prev-card':
    case 'tab':
      return state;
  }
}

function escPanel(state: ViewState): ViewState {
  if (state.tab === 'files' && state.changeSearch !== '') {
    return searchChanges(state, '');
  }
  if (state.tab === 'timing' && state.timingSearch !== '') {
    return { ...state, timingSearch: '', scroll: 0 };
  }

  return { ...state, focus: 'tabs' };
}

function stepPanel(state: ViewState, key: LevelKey, context: FocusContext): ViewState {
  if (key === 'esc') {
    return escPanel(state);
  }
  switch (state.tab) {
    case 'overview':
      return stepOverview(state, key, context);
    case 'context':
      return stepFileList(state, key, context);
    case 'files':
      return stepChangeList(state, key, context);
    case 'gate':
      return state;
    case 'brief':
    case 'chat':
    case 'log':
    case 'timing':
      return stepTextPanel(state, key, context);
  }
}

function stepReader(state: ViewState, key: LevelKey, context: FocusContext): ViewState {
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

function stepInput(state: ViewState, key: LevelKey, context: FocusContext): ViewState {
  if (state.tab === 'files' || state.tab === 'gate') {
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
      return state;
  }
}

function showLog(state: ViewState, tabs: TaskViewTabs): ViewState {
  return state.focus === 'input' ? state : showView(state, tabs, { view: 'log', scroll: FOLLOW });
}

function showTiming(state: ViewState, tabs: TaskViewTabs): ViewState {
  return state.focus === 'input' ? state : showView(state, tabs, { view: 'timing', scroll: 0 });
}

/** Pure; see the transition table in plan.md. Unlisted (level, key) pairs return the state unchanged. */
export function stepFocus(state: ViewState, key: FocusKey, context: FocusContext): FocusStep {
  if (key === 'show-log') {
    return { state: showLog(state, context.tabs), closeView: false };
  }
  if (key === 'show-timing') {
    return { state: showTiming(state, context.tabs), closeView: false };
  }
  if (key === 'next-pane' || key === 'prev-pane') {
    return { state: stepPane(state, key === 'next-pane' ? 1 : -1, context.tabs), closeView: false };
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
  gate: 'gate-tab',
  log: 'text',
  timing: 'timing',
};

const INPUT_SCOPES: Partial<Record<ViewTab, ViewKeyScope>> = { files: 'files-input', gate: 'gate-tab-prompt' };

/** The key scope of the focused level. */
export function viewKeyScope(state: Pick<ViewState, 'focus' | 'tab'>): ViewKeyScope {
  switch (state.focus) {
    case 'tabs':
      return 'tabs';
    case 'reader':
      return state.tab === 'files' ? 'diff' : 'reader';
    case 'input':
      return INPUT_SCOPES[state.tab] ?? 'input';
    case 'panel':
      return PANEL_SCOPES[state.tab];
  }
}

/** What has the keys in the gate tab. `held` is GatePanels.focus; only its 'typing' counts here. */
export function gateTabFocus({ focus, tab }: Pick<ViewState, 'focus' | 'tab'>, held: GatePanelFocus): GatePanelFocus {
  if (tab !== 'gate' || focus !== 'panel') {
    return 'none';
  }

  return held === 'typing' ? 'typing' : 'options';
}

const PANE_FOCUS: Partial<Record<PaneId, ViewState['focus']>> = {
  'brief-text': 'panel',
  'log-text': 'panel',
  'timing-text': 'panel',
  'context-reader': 'reader',
  'chat-history': 'input',
  'chat-input': 'input',
  'files-input': 'input',
  'gate-panel': 'panel',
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
    case 'brief-text':
    case 'log-text':
    case 'timing-text':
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
      return moveChangeCursor(state, delta, context.changeRows);
    case 'chat-input':
    case 'dashboard-detail':
    case 'dashboard-list':
    case 'files-input':
    case 'gate-panel':
      return state;
  }
}

/** Scrolls the pane under the pointer; the keys stay where they are. */
function wheel(state: ViewState, target: HitTarget, { delta, context }: WheelRequest): ViewState {
  if (target.kind !== 'link' && target.kind !== 'pane') {
    return state;
  }
  const { pane } = target;
  const card = CARD_OF_PANE[pane];
  if (card !== undefined) {
    return moveInCard(state, card, { delta, context, lines: WHEEL_LINES });
  }
  const view = viewOfPane(pane);
  if (view === undefined || view === 'gate' || view === 'overview' || isOverviewPane(pane)) {
    return state;
  }
  const window = { ...context, ...context.others[view] };

  return withPaneState(state, view, wheelPane(paneState(state, view), pane, { delta, context: window }));
}

function pressFilesPane(
  state: ViewState,
  pane: 'files-diff' | 'files-list',
  request: { row: number | undefined; context: FocusContext }
): ViewState {
  const { row, context } = request;
  if (pane === 'files-list') {
    const pressed = row === undefined ? undefined : context.changeRows[row];

    return { ...(pressed === undefined ? state : selectRow(state, pressed)), focus: 'panel' };
  }

  return context.changeCount === 0 ? state : { ...selectHunk(state, row ?? state.hunk), focus: 'reader' };
}

type PaneTarget = Extract<HitTarget, { kind: 'pane' }>;

function pressPane(state: ViewState, target: PaneTarget, context: FocusContext): ViewState {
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

/** The state with the keys on the pane, or the card, under the pointer. */
function focusPane(state: ViewState, target: PaneTarget, context: FocusContext): ViewState {
  const card = CARD_OF_PANE[target.pane];
  if (card !== undefined) {
    return focusCard(state, card);
  }
  const view = viewOfPane(target.pane);

  return view === undefined ? state : pressPane(activateView(state, view), target, context);
}

/** A link in a view that has its tab to itself leaves the focus alone. */
function pressLink(state: ViewState, target: Extract<HitTarget, { kind: 'link' }>, context: FocusContext): ViewState {
  const { pane, linkIndex = state.link } = target;
  const movesFocus = isOverviewPane(pane) || hasSeveralPanes(state, context.tabs);

  return movesFocus ? { ...focusPane(state, { kind: 'pane', pane, row: undefined }, context), link: linkIndex } : state;
}

function press(state: ViewState, target: HitTarget, context: FocusContext): MouseStep {
  switch (target.kind) {
    case 'tab':
      return { state: { ...showTab(state, context.tabs, target.tab), focus: 'tabs' }, openUrl: undefined };
    case 'pane':
      return { state: focusPane(state, target, context), openUrl: undefined };
    case 'link':
      return { state: pressLink(state, target, context), openUrl: target.url };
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
