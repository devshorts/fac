/** Task files that get a view tab, in tab order (brief.md is the Brief tab). Other *.md files follow, sorted by name. */
export const TASK_FILE_ORDER: readonly string[] = [
  'brief.md',
  'plan.md',
  'plan-review.md',
  'questions.md',
  'design.md',
  'review.md',
  'ci.md',
];

const BRIEF_FILE = 'brief.md';

/** Lines a text tab shows at once. Fixed; does not follow terminal height. */
export const VIEW_VIEWPORT_LINES = 20;

/** Scroll value that pins the viewport to the bottom, so new lines stay in view. */
export const FOLLOW = Number.POSITIVE_INFINITY;

export type ViewTab =
  | { readonly kind: 'overview' }
  | { readonly kind: 'chat' }
  | { readonly kind: 'brief' }
  | { readonly kind: 'file'; readonly name: string }
  | { readonly kind: 'log' };

export interface ViewState {
  readonly tab: ViewTab;
  /** Index of the first line shown on a text tab; 0 = top, FOLLOW = bottom. */
  readonly scroll: number;
  /** Index of the selected link in the Overview's Artifacts list. */
  readonly link: number;
}

export const OVERVIEW_TAB: ViewTab = { kind: 'overview' };
export const CHAT_TAB: ViewTab = { kind: 'chat' };
export const BRIEF_TAB: ViewTab = { kind: 'brief' };
export const LOG_TAB: ViewTab = { kind: 'log' };
export const INITIAL_VIEW: ViewState = { tab: OVERVIEW_TAB, scroll: 0, link: 0 };

/** Stable identity for a tab: 'overview' | 'chat' | 'brief' | 'log' | 'file:<name>'. */
export function tabId(tab: ViewTab): string {
  return tab.kind === 'file' ? `file:${tab.name}` : tab.kind;
}

const FIXED_LABELS: Record<Exclude<ViewTab['kind'], 'file'>, string> = {
  overview: 'Overview',
  chat: 'Chat',
  brief: 'Brief',
  log: 'Log',
};

/** Text shown in the tab strip. */
export function tabLabel(tab: ViewTab): string {
  return tab.kind === 'file' ? tab.name : FIXED_LABELS[tab.kind];
}

/** Overview, Chat, Brief, one tab per task file except brief.md (in the order given), then Log. */
export function viewTabs(files: readonly string[]): ViewTab[] {
  const fileTabs = files.filter((name) => name !== BRIEF_FILE).map((name): ViewTab => ({ kind: 'file', name }));
  return [OVERVIEW_TAB, CHAT_TAB, BRIEF_TAB, ...fileTabs, LOG_TAB];
}

function indexOfTab(tabs: readonly ViewTab[], tab: ViewTab): number {
  const id = tabId(tab);
  return tabs.findIndex((candidate) => tabId(candidate) === id);
}

function initialScroll(tab: ViewTab): number {
  return tab.kind === 'chat' ? FOLLOW : 0;
}

/** The state's tab if it is still in `tabs`; otherwise INITIAL_VIEW. */
export function resolveView(state: ViewState, tabs: readonly ViewTab[]): ViewState {
  return indexOfTab(tabs, state.tab) >= 0 ? state : INITIAL_VIEW;
}

/** Moves one tab left (-1) or right (+1), clamped at both ends. Resets the scroll when the tab changes. */
export function stepTab(state: ViewState, tabs: readonly ViewTab[], delta: -1 | 1): ViewState {
  const index = Math.max(indexOfTab(tabs, state.tab), 0);
  const next = tabs[Math.min(Math.max(index + delta, 0), tabs.length - 1)];
  if (next === undefined || tabId(next) === tabId(state.tab)) {
    return state;
  }
  return { ...state, tab: next, scroll: initialScroll(next) };
}

/** Clamps an offset to [0, max(0, lineCount - viewport)]. */
export function clampScroll(offset: number, lineCount: number, viewport: number): number {
  return Math.min(Math.max(offset, 0), Math.max(0, lineCount - viewport));
}

/**
 * Scrolls a text tab by `delta` lines. Clamps the stored offset to the current text first (it may have
 * shrunk since the last poll), then steps and clamps again. On Chat, reaching the bottom follows new lines.
 * No-op on Overview.
 */
export function scrollBy(state: ViewState, request: { delta: -1 | 1; lineCount: number; viewport: number }): ViewState {
  if (state.tab.kind === 'overview') {
    return state;
  }
  const bottom = clampScroll(FOLLOW, request.lineCount, request.viewport);
  const current = clampScroll(state.scroll, request.lineCount, request.viewport);
  const next = clampScroll(current + request.delta, request.lineCount, request.viewport);
  return { ...state, scroll: state.tab.kind === 'chat' && next === bottom ? FOLLOW : next };
}

/** Moves the selected Overview link, clamped to [0, count - 1]. */
export function moveLink(state: ViewState, delta: -1 | 1, count: number): ViewState {
  return { ...state, link: Math.min(Math.max(state.link + delta, 0), Math.max(count - 1, 0)) };
}

/** Shows the tab for `file` (brief.md is the Brief tab) with the scroll at the top; keeps the state when it has no tab. */
export function showFile(state: ViewState, tabs: readonly ViewTab[], file: string | undefined): ViewState {
  const wanted: ViewTab | undefined =
    file === undefined ? undefined : file === BRIEF_FILE ? BRIEF_TAB : { kind: 'file', name: file };
  if (wanted === undefined || indexOfTab(tabs, wanted) < 0) {
    return state;
  }
  return { ...state, tab: wanted, scroll: 0 };
}
