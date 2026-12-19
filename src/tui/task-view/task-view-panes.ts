import { type FocusLevel, FOLLOW, type SingleView, type ViewState, type ViewTab } from './task-view-state.js';

/** Where the keys go first in each view. */
export const ENTRY_FOCUS: Readonly<Record<ViewTab, FocusLevel>> = {
  overview: 'panel',
  chat: 'input',
  brief: 'panel',
  context: 'panel',
  files: 'panel',
  gate: 'panel',
  log: 'panel',
  timing: 'panel',
};

/** The scroll of a view without the keys: where it was, else Chat at its end and the rest at the top. */
function parkedScroll({ parked }: ViewState, view: SingleView): number {
  return parked[view] ?? (view === 'chat' ? FOLLOW : 0);
}

/** The parked scrolls with that of the view that has the keys; the Overview cards and the gate keep theirs elsewhere. */
function parkScroll(state: ViewState): ViewState['parked'] {
  return state.tab === 'overview' || state.tab === 'gate'
    ? state.parked
    : { ...state.parked, [state.tab]: state.scroll };
}

/** The state `view` is drawn from and stepped on: the state itself when it has the keys, else it without the focus. */
export function paneState(state: ViewState, view: SingleView): ViewState {
  return state.tab === view ? state : { ...state, tab: view, focus: 'tabs', scroll: parkedScroll(state, view) };
}

/** Writes a step made on paneState(state, view) back; the view with the keys keeps them. */
export function withPaneState(state: ViewState, view: SingleView, pane: ViewState): ViewState {
  if (state.tab === view) {
    return pane;
  }
  const { tab, focus, scroll } = state;

  return { ...pane, tab, focus, scroll, parked: { ...pane.parked, [view]: pane.scroll } };
}

/** Gives a view of the shown tab the keys where it is scrolled to; the state itself when it has them already. */
export function activateView(state: ViewState, view: ViewTab): ViewState {
  if (state.tab === view) {
    return state;
  }
  const scroll = view === 'overview' || view === 'gate' ? 0 : parkedScroll(state, view);

  return { ...state, tab: view, focus: ENTRY_FOCUS[view], scroll, parked: parkScroll(state) };
}
