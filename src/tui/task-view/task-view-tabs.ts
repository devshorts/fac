import type { LayoutNode, UiLayout } from '../layout/layout-schema.js';
import type { WidgetId } from '../layout/widget-catalog.js';

import { TASK_BRIEF_FILE } from '../../tasks/task-brief.js';
import { displayWidth } from '../text/display-width.js';
import { terminalText } from '../text/terminal-text.js';
import { OVERVIEW_CARD_SPECS, type OverviewCard } from './overview-card-specs.js';
import { DIFF_START, FOLLOW, INITIAL_VIEW, SINGLE_VIEWS, type SingleView, type ViewState } from './task-view-state.js';

export type CardIds = readonly [OverviewCard, ...OverviewCard[]];

export interface CardsPane {
  readonly kind: 'cards';
  readonly node: LayoutNode;
  /** In tree order, which is the focus order. */
  readonly cards: CardIds;
}

export type TabPane = CardsPane | { readonly kind: 'view'; readonly view: SingleView };

export interface TaskViewTab {
  /** Safe to write to the terminal. */
  readonly label: string;
  readonly pane: TabPane;
}

export type TaskViewTabs = readonly [TaskViewTab, ...TaskViewTab[]];

/** The view on screen, with the card that has or last had the focus. */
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

function tabPane(node: LayoutNode): TabPane {
  if (node.type === 'pane' && isSingleView(node.widget)) {
    return { kind: 'view', view: node.widget };
  }

  const widgets = widgetsIn(node);
  const [first, ...others] = widgets.flatMap(widget => cardOfWidget(widget) ?? []);
  if (first === undefined || others.length + 1 < widgets.length) {
    throw new Error(`A tab of the task view layout cannot hold ${widgets.join(', ')}.`);
  }

  return { kind: 'cards', node, cards: [first, ...others] };
}

/** The tabs of the layout's task view; throws on a tree that validateLayout rejects. */
export function taskViewTabs({ taskView }: UiLayout): TaskViewTabs {
  const children = taskView.type === 'tabs' ? taskView.children : [{ label: ONLY_TAB_LABEL, node: taskView }];
  const [first, ...others] = children.map(({ label, node }) => ({ label: terminalText(label), pane: tabPane(node) }));
  if (first === undefined) {
    throw new Error('The task view layout has no tabs.');
  }
  const tabs: TaskViewTabs = [first, ...others];
  if (!holdsView(tabs, 'chat')) {
    throw new Error('The task view layout has no chat pane.');
  }

  return tabs;
}

function isShowing({ pane }: TaskViewTab, { tab, card }: ShownView): boolean {
  return pane.kind === 'cards' ? tab === 'overview' && pane.cards.includes(card) : pane.view === tab;
}

export function holdsView(tabs: TaskViewTabs, view: SingleView): boolean {
  return tabs.some(({ pane }) => pane.kind === 'view' && pane.view === view);
}

/** Index of the tab that holds the state's view, on Overview its card; undefined when the tree hides it. */
export function shownTabIndex(tabs: TaskViewTabs, state: ShownView): number | undefined {
  const index = tabs.findIndex(tab => isShowing(tab, state));

  return index < 0 ? undefined : index;
}

/** The cards of the shown tab; undefined on a tab without cards. */
export function shownCards(tabs: TaskViewTabs, state: ShownView): CardsPane | undefined {
  const pane = tabs.find(tab => isShowing(tab, state))?.pane;

  return pane?.kind === 'cards' ? pane : undefined;
}

/** The same tab returns the state; another starts at its top, Chat at its end, and Overview at its first card. */
export function showTab(state: ViewState, tabs: TaskViewTabs, index: number): ViewState {
  const pane = tabs[index]?.pane;
  if (pane === undefined || index === shownTabIndex(tabs, state)) {
    return state;
  }
  if (pane.kind === 'cards') {
    return { ...state, ...DIFF_START, tab: 'overview', card: pane.cards[0] };
  }

  return { ...state, ...DIFF_START, tab: pane.view, scroll: pane.view === 'chat' ? FOLLOW : DIFF_START.scroll };
}

/** What a task shows when it opens. */
export function firstView(tabs: TaskViewTabs): ViewState {
  return showTab(INITIAL_VIEW, tabs, 0);
}

/**
 * The state itself while the tree shows its view. Else the first tab, or the first one with cards when the tree hides
 * the card, with the focus on the tab bar.
 */
export function placeView(state: ViewState, tabs: TaskViewTabs): ViewState {
  if (shownTabIndex(tabs, state) !== undefined) {
    return state;
  }
  const withCards = state.tab === 'overview' ? tabs.findIndex(({ pane }) => pane.kind === 'cards') : -1;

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
    return { ...state, tab: 'brief', focus: 'panel', scroll: 0 };
  }

  return holdsView(tabs, 'context')
    ? { ...state, tab: 'context', focus: 'panel', file: names.indexOf(name), scroll: 0 }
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

  for (const [tab, { label: name, pane }] of tabs.entries()) {
    const label = pane.kind === 'view' && pane.view === 'context' ? `${name} (${fileCount})` : name;
    const width = displayWidth(label) + 2;
    cells.push({ tab, label, start, width });
    start += width + 1;
  }

  return cells;
}
