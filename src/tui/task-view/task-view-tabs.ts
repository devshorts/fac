import type { LayoutNode, UiLayout } from '../layout/layout-schema.js';
import type { WidgetId } from '../layout/widget-catalog.js';

import { TASK_BRIEF_FILE } from '../../tasks/task-brief.js';
import { displayWidth } from '../text/display-width.js';
import { terminalText } from '../text/terminal-text.js';
import { OVERVIEW_CARD_SPECS, type OverviewCard } from './overview-card-specs.js';
import { activateView, ENTRY_FOCUS } from './task-view-panes.js';
import {
  DIFF_START,
  FOLLOW,
  GATE_TAB_LABEL,
  INITIAL_VIEW,
  SINGLE_VIEWS,
  type SingleView,
  type ViewState,
  type ViewTab,
} from './task-view-state.js';

export type CardIds = readonly [OverviewCard, ...OverviewCard[]];

export interface CardsPane {
  readonly kind: 'cards';
  readonly node: LayoutNode;
  /** In tree order, which is the focus order. */
  readonly cards: CardIds;
}

export interface ViewPane {
  readonly kind: 'view';
  readonly node: LayoutNode;
  readonly view: SingleView;
}

/** The only pane of the gate's tab. */
export interface GatePane {
  readonly kind: 'gate';
}

export type TabPane = CardsPane | GatePane | ViewPane;

export interface TaskViewTab {
  /** Safe to write to the terminal. */
  readonly label: string;
  /** undefined for the gate's tab, which is not in the layout. */
  readonly node: LayoutNode | undefined;
  /** In tree order, which is the focus order. A largest subtree of cards only is one pane. */
  readonly panes: readonly [TabPane, ...TabPane[]];
}

export type TaskViewTabs = readonly [TaskViewTab, ...TaskViewTab[]];

/** The view with the keys, with the card that has or last had the focus. */
type ShownView = Pick<ViewState, 'card' | 'tab'>;

/** The label of a task view without tabs, so that the strip still shows where the focus is. */
const ONLY_TAB_LABEL = 'Task';

/** undefined for a widget that is not an Overview card. */
export function cardOfWidget(widget: WidgetId): OverviewCard | undefined {
  return OVERVIEW_CARD_SPECS.find(spec => spec.widget === widget)?.id;
}

function isSingleView(widget: WidgetId): widget is SingleView {
  return (SINGLE_VIEWS as readonly WidgetId[]).includes(widget);
}

/** The widgets at or below `node`, in tree order. */
function widgetsIn(node: LayoutNode): WidgetId[] {
  return node.type === 'pane' ? [node.widget] : node.children.flatMap(widgetsIn);
}

function panesOf(node: LayoutNode): TabPane[] {
  const widgets = widgetsIn(node);
  const [first, ...others] = widgets.flatMap(widget => cardOfWidget(widget) ?? []);
  if (first !== undefined && others.length + 1 === widgets.length) {
    return [{ kind: 'cards', node, cards: [first, ...others] }];
  }
  if (node.type === 'split') {
    return node.children.flatMap(panesOf);
  }
  if (!isSingleView(node.widget)) {
    throw new Error(`A tab of the task view layout cannot hold ${node.widget}.`);
  }

  return [{ kind: 'view', node, view: node.widget }];
}

function taskViewTab(label: string, node: LayoutNode): TaskViewTab {
  const [first, ...others] = panesOf(node);
  if (first === undefined) {
    throw new Error(`The tab ${label} of the task view layout has no panes.`);
  }

  return { label: terminalText(label), node, panes: [first, ...others] };
}

/** The tabs of the layout's task view; throws on a tree that validateLayout rejects. */
export function taskViewTabs({ taskView }: UiLayout): TaskViewTabs {
  const children = taskView.type === 'tabs' ? taskView.children : [{ label: ONLY_TAB_LABEL, node: taskView }];
  const [first, ...others] = children.map(({ label, node }) => taskViewTab(label, node));
  if (first === undefined) {
    throw new Error('The task view layout has no tabs.');
  }
  const tabs: TaskViewTabs = [first, ...others];
  if (!holdsView(tabs, 'chat')) {
    throw new Error('The task view layout has no chat pane.');
  }

  return tabs;
}

/** The tabs with the gate's tab before them. */
export function withGateTab(tabs: TaskViewTabs): TaskViewTabs {
  return [{ label: GATE_TAB_LABEL, node: undefined, panes: [{ kind: 'gate' }] }, ...tabs];
}

function viewOfTabPane(pane: TabPane): ViewTab {
  switch (pane.kind) {
    case 'cards':
      return 'overview';
    case 'gate':
      return 'gate';
    case 'view':
      return pane.view;
  }
}

function hasKeys(pane: TabPane, { tab, card }: ShownView): boolean {
  return viewOfTabPane(pane) === tab && (pane.kind !== 'cards' || pane.cards.includes(card));
}

export function tabHoldsView({ panes }: TaskViewTab, view: SingleView): boolean {
  return panes.some(pane => pane.kind === 'view' && pane.view === view);
}

export function holdsView(tabs: TaskViewTabs, view: SingleView): boolean {
  return tabs.some(tab => tabHoldsView(tab, view));
}

/** Index of the tab that holds the state's view, on Overview its card; undefined when the tree hides it. */
export function shownTabIndex(tabs: TaskViewTabs, state: ShownView): number | undefined {
  const index = tabs.findIndex(({ panes }) => panes.some(pane => hasKeys(pane, state)));

  return index < 0 ? undefined : index;
}

export function shownTab(tabs: TaskViewTabs, state: ShownView): TaskViewTab | undefined {
  return tabs.find(({ panes }) => panes.some(pane => hasKeys(pane, state)));
}

/** The cards beside the one with the keys; undefined while another view has them. */
export function shownCards(tabs: TaskViewTabs, state: ShownView): CardsPane | undefined {
  const pane = shownTab(tabs, state)?.panes.find(candidate => hasKeys(candidate, state));

  return pane?.kind === 'cards' ? pane : undefined;
}

/** The same tab returns the state; another shows its first pane, each view at its top, Chat at its end and the first cards. */
export function showTab(state: ViewState, tabs: TaskViewTabs, index: number): ViewState {
  const tab = tabs[index];
  if (tab === undefined || index === shownTabIndex(tabs, state)) {
    return state;
  }
  const [first] = tab.panes;
  const card = tab.panes.find(pane => pane.kind === 'cards')?.cards[0] ?? state.card;
  const view = viewOfTabPane(first);

  return { ...state, ...DIFF_START, tab: view, card, parked: {}, scroll: view === 'chat' ? FOLLOW : DIFF_START.scroll };
}

/** The pane `delta` places on in the shown tab, wrapping, with the keys; the state itself on a tab with one pane. */
export function stepPane(state: ViewState, delta: -1 | 1, tabs: TaskViewTabs): ViewState {
  const panes = shownTab(tabs, state)?.panes ?? [];
  const index = panes.findIndex(pane => hasKeys(pane, state));
  const next = panes.length > 1 ? panes.at((index + delta) % panes.length) : undefined;
  if (next === undefined) {
    return state;
  }
  if (next.kind !== 'cards') {
    return activateView(state, viewOfTabPane(next));
  }

  return { ...activateView(state, 'overview'), card: (delta === 1 ? next.cards[0] : next.cards.at(-1)) ?? state.card };
}

/** Gives `view` the keys at `scroll`, beside the other panes when its tab shows; the state itself when the tree hides it. */
export function showView(
  state: ViewState,
  tabs: TaskViewTabs,
  { view, scroll }: { readonly view: SingleView; readonly scroll: number }
): ViewState {
  if (!holdsView(tabs, view)) {
    return state;
  }
  const tab = shownTab(tabs, state);
  const parked = tab !== undefined && tabHoldsView(tab, view) ? activateView(state, view).parked : {};

  return { ...state, tab: view, focus: ENTRY_FOCUS[view], scroll, parked };
}

/** What a task shows when it opens. */
export function firstView(tabs: TaskViewTabs): ViewState {
  return showTab(INITIAL_VIEW, tabs, 0);
}

/**
 * The state itself while a tab shows its view. Else, with the focus on the tab bar, a view that was beside it, where
 * it was scrolled to; or the first tab, or the first one with cards when the tree hides the card.
 */
export function placeView(state: ViewState, tabs: TaskViewTabs): ViewState {
  if (shownTabIndex(tabs, state) !== undefined) {
    return state;
  }
  const neighbour = SINGLE_VIEWS.find(view => state.parked[view] !== undefined && holdsView(tabs, view));
  if (neighbour !== undefined) {
    return { ...activateView(state, neighbour), focus: 'tabs' };
  }

  const withCards =
    state.tab === 'overview' ? tabs.findIndex(({ panes }) => panes.some(pane => pane.kind === 'cards')) : -1;

  return { ...showTab(state, tabs, Math.max(withCards, 0)), focus: 'tabs' };
}

/**
 * Shows an existing task file from its top with the panel focused: brief.md on Brief, or on Context when the tree has
 * no Brief; another file on Context. Unchanged when the file or a view for it is missing.
 */
export function showFile(
  state: ViewState,
  tabs: TaskViewTabs,
  { names, name }: { readonly names: readonly string[]; readonly name: string | undefined }
): ViewState {
  if (name === undefined || !names.includes(name)) {
    return state;
  }
  if (name === TASK_BRIEF_FILE && holdsView(tabs, 'brief')) {
    return showView(state, tabs, { view: 'brief', scroll: 0 });
  }

  return holdsView(tabs, 'context')
    ? { ...showView(state, tabs, { view: 'context', scroll: 0 }), file: names.indexOf(name) }
    : state;
}

/** Column span of a tab's label in the tab strip row: ` <label> ` with one space between. */
export interface TabCell {
  /** Index of the tab. */
  readonly tab: number;
  readonly label: string;
  readonly start: number;
  readonly width: number;
}

/** The label of the tab that holds Context says how many files the task has. */
export function tabStripCells(tabs: TaskViewTabs, fileCount: number): readonly TabCell[] {
  const cells: TabCell[] = [];
  let start = 0;

  for (const [tab, shown] of tabs.entries()) {
    const { label: name } = shown;
    const label = tabHoldsView(shown, 'context') ? `${name} (${fileCount})` : name;
    const width = displayWidth(label) + 2;
    cells.push({ tab, label, start, width });
    start += width + 1;
  }

  return cells;
}
