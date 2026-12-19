import { describe, expect, it } from 'vitest';

import type { HitTarget } from '../hit-regions.js';
import type { MouseEvent } from '../terminal/mouse-events.js';

import { changedFile, changedHunk } from '../../testing/changed-file-fixtures.js';
import { column, DEFAULT_TABS, pane as layoutPane, row, treeOf } from '../../testing/layout-trees.js';
import { overviewPane } from '../hit-regions.js';
import { changeTreeRows } from './files/change-tree.js';
import { OVERVIEW_CARD_SPECS, type OverviewCard, perCard } from './overview-card-specs.js';
import {
  type FocusContext,
  type FocusKey,
  gateTabFocus,
  stepFocus,
  stepMouse,
  viewKeyScope,
  WHEEL_LINES,
} from './task-view-focus.js';
import { CHANGE_LINE_CAP, clampScroll, FOLLOW, INITIAL_VIEW, type ViewState } from './task-view-state.js';
import { taskViewTabs, withGateTab } from './task-view-tabs.js';

const OVERVIEW_CARDS = OVERVIEW_CARD_SPECS.map(({ id }) => id);

/** Chat, then three cards; no other view. */
const CHAT_AND_CARDS = taskViewTabs(
  treeOf(
    ['Chat', layoutPane('chat')],
    ['Cards', row(column(layoutPane('decisions'), layoutPane('now')), layoutPane('links'))]
  )
);

/** One tab: two cards, then Chat and Log. */
const FOUR_PLACES = taskViewTabs(
  treeOf(['Work', row(column(layoutPane('now'), layoutPane('links')), row(layoutPane('chat'), layoutPane('log')))])
);

function rowsOf(paths: readonly string[], view: Partial<ViewState> = {}) {
  return changeTreeRows(
    paths.map(path => changedFile(path)),
    { ...INITIAL_VIEW, ...view }
  );
}

const CONTEXT: FocusContext = {
  tabs: DEFAULT_TABS,
  others: {},
  fileCount: 3,
  changeRows: rowsOf(['a.ts', 'b.ts', 'c.ts']),
  changeCount: 3,
  hunkRows: [0, 6, 20],
  linkCount: 2,
  lineCount: 40,
  viewport: 10,
  cards: {
    stageTimes: { lineCount: 30, viewport: 10, scroll: 0 },
    sentBack: { lineCount: 8, viewport: 2, scroll: 0 },
    now: { lineCount: 3, viewport: 3, scroll: 0 },
    changes: { lineCount: 5, viewport: 2, scroll: 0 },
    links: { lineCount: 9, viewport: 4, scroll: 0 },
    decisions: { lineCount: 12, viewport: 4, scroll: 0 },
    brief: { lineCount: 20, viewport: 5, scroll: 0 },
  },
};

const DECISIONS_FIT: Partial<FocusContext> = {
  cards: { ...CONTEXT.cards, decisions: { lineCount: 3, viewport: 4, scroll: 0 } },
};

/** CONTEXT as a frame of `state` gives it: each card shows the line the state scrolled it to. */
function contextOf(state: ViewState, overrides: Partial<FocusContext> = {}): FocusContext {
  const context = { ...CONTEXT, ...overrides };

  const cards = perCard(({ id }) => {
    const { lineCount, viewport } = context.cards[id];

    return { lineCount, viewport, scroll: clampScroll(state.cardScroll[id] ?? 0, lineCount, viewport) };
  });

  return { ...context, cards };
}

function at(overrides: Partial<ViewState>): ViewState {
  return { ...INITIAL_VIEW, ...overrides };
}

/** Inside Overview with `card` focused; `scroll` sets that card's first line. */
function inCard(card: OverviewCard, scroll = INITIAL_VIEW.cardScroll[card]): ViewState {
  return at({ focus: 'panel', card, cardScroll: { ...INITIAL_VIEW.cardScroll, [card]: scroll } });
}

interface FocusRow {
  readonly name: string;
  readonly state: ViewState;
  readonly key: FocusKey;
  readonly context?: Partial<FocusContext>;
  readonly expected: Partial<ViewState>;
  readonly closeView?: boolean;
}

const FOCUS_ROWS: readonly FocusRow[] = [
  {
    name: 'tab bar + right shows the next tab',
    state: at({}),
    key: 'right',
    expected: { tab: 'chat', focus: 'tabs', scroll: FOLLOW },
  },
  {
    name: 'tab bar + left on Overview stays',
    state: at({}),
    key: 'left',
    expected: { tab: 'overview', focus: 'tabs' },
  },
  {
    name: 'tab bar + right on Timing stays',
    state: at({ tab: 'timing' }),
    key: 'right',
    expected: { tab: 'timing', focus: 'tabs' },
  },
  {
    name: 'tab bar + left resets the scroll of the new tab',
    state: at({ tab: 'log', scroll: 7 }),
    key: 'left',
    expected: { tab: 'files', focus: 'tabs', scroll: 0 },
  },
  {
    name: 'opening the Files tab starts the diff at its top',
    state: at({ tab: 'context', hunk: 2, diffLimit: 1000, scroll: 7 }),
    key: 'right',
    expected: { tab: 'files', scroll: 0, hunk: 0, diffLimit: CHANGE_LINE_CAP },
  },
  {
    name: 'Files list + down selects the next file at the top of its diff',
    state: at({ tab: 'files', focus: 'panel', scroll: 9, hunk: 1, diffLimit: 1000 }),
    key: 'down',
    expected: { change: 1, changePath: 'b.ts', scroll: 0, hunk: 0, diffLimit: CHANGE_LINE_CAP, focus: 'panel' },
  },
  {
    name: 'Files list + down on the last file keeps the diff where it is',
    state: at({ tab: 'files', focus: 'panel', change: 2, scroll: 9 }),
    key: 'down',
    expected: { change: 2, scroll: 9 },
  },
  {
    name: 'Files list + up selects the previous file',
    state: at({ tab: 'files', focus: 'panel', change: 2 }),
    key: 'up',
    expected: { change: 1, changePath: 'b.ts' },
  },
  {
    name: 'Files list on the first file + up returns to the tab bar',
    state: at({ tab: 'files', focus: 'panel' }),
    key: 'up',
    expected: { focus: 'tabs' },
  },
  {
    name: 'Files list + right opens the diff where it is',
    state: at({ tab: 'files', focus: 'panel', scroll: 6, hunk: 1 }),
    key: 'right',
    expected: { focus: 'reader', scroll: 6, hunk: 1 },
  },
  {
    name: 'Files list with no files + right stays',
    state: at({ tab: 'files', focus: 'panel' }),
    key: 'right',
    context: { changeRows: [], changeCount: 0 },
    expected: { focus: 'panel' },
  },
  {
    name: 'Files list + esc returns to the tab bar',
    state: at({ tab: 'files', focus: 'panel' }),
    key: 'esc',
    expected: { focus: 'tabs' },
  },
  {
    name: 'diff + esc returns to the list',
    state: at({ tab: 'files', focus: 'reader', scroll: 6 }),
    key: 'esc',
    expected: { focus: 'panel', scroll: 6 },
  },
  {
    name: 'diff + down keeps the hunk while a row of it shows',
    state: at({ tab: 'files', focus: 'reader', scroll: 4 }),
    key: 'down',
    expected: { scroll: 5, hunk: 0 },
  },
  {
    name: 'diff + down selects the first hunk on screen once the selected one is gone',
    state: at({ tab: 'files', focus: 'reader', scroll: 5 }),
    key: 'down',
    expected: { scroll: 6, hunk: 1 },
  },
  {
    name: 'Files input + esc returns to the list',
    state: at({ tab: 'files', focus: 'input', scroll: 6, hunk: 1 }),
    key: 'esc',
    expected: { focus: 'panel', scroll: 6, hunk: 1 },
  },
  {
    name: 'Files input + up does nothing',
    state: at({ tab: 'files', focus: 'input', scroll: 6 }),
    key: 'up',
    expected: { focus: 'input', scroll: 6 },
  },
  {
    name: 'Files input + tab does nothing',
    state: at({ tab: 'files', focus: 'input' }),
    key: 'tab',
    expected: { toolsExpanded: false },
  },
  {
    name: 'tab bar + down enters the panel',
    state: at({ tab: 'brief' }),
    key: 'down',
    expected: { tab: 'brief', focus: 'panel' },
  },
  {
    name: 'Chat tab bar + down focuses the input at the bottom',
    state: at({ tab: 'chat', scroll: 3 }),
    key: 'down',
    expected: { focus: 'input', scroll: FOLLOW },
  },
  { name: 'tab bar + esc closes the view', state: at({}), key: 'esc', expected: { focus: 'tabs' }, closeView: true },
  {
    name: 'Chat tab bar + tab toggles tool runs',
    state: at({ tab: 'chat' }),
    key: 'tab',
    expected: { toolsExpanded: true, focus: 'tabs' },
  },
  {
    name: 'Chat input + tab toggles tool runs back',
    state: at({ tab: 'chat', focus: 'input', toolsExpanded: true }),
    key: 'tab',
    expected: { toolsExpanded: false, focus: 'input' },
  },
  {
    name: 'panel at the top + up returns to the tab bar',
    state: at({ tab: 'brief', focus: 'panel' }),
    key: 'up',
    expected: { focus: 'tabs', scroll: 0 },
  },
  {
    name: 'panel + up scrolls up',
    state: at({ tab: 'brief', focus: 'panel', scroll: 3 }),
    key: 'up',
    expected: { focus: 'panel', scroll: 2 },
  },
  {
    name: 'panel + down scrolls down',
    state: at({ tab: 'log', focus: 'panel' }),
    key: 'down',
    expected: { scroll: 1 },
  },
  {
    name: 'panel + down stops at the last page',
    state: at({ tab: 'log', focus: 'panel', scroll: 30 }),
    key: 'down',
    expected: { scroll: 30 },
  },
  {
    name: 'panel + esc returns to the tab bar',
    state: at({ tab: 'brief', focus: 'panel', scroll: 4 }),
    key: 'esc',
    expected: { focus: 'tabs', scroll: 4 },
  },
  {
    name: 'Context list + right opens the reader',
    state: at({ tab: 'context', focus: 'panel', scroll: 5 }),
    key: 'right',
    expected: { focus: 'reader', scroll: 0 },
  },
  {
    name: 'Context list with no files + right stays',
    state: at({ tab: 'context', focus: 'panel' }),
    key: 'right',
    context: { fileCount: 0 },
    expected: { focus: 'panel' },
  },
  {
    name: 'Context list on the first file + up returns to the tab bar',
    state: at({ tab: 'context', focus: 'panel' }),
    key: 'up',
    expected: { focus: 'tabs' },
  },
  {
    name: 'Context list + up selects the previous file at its top',
    state: at({ tab: 'context', focus: 'panel', file: 2, scroll: 6 }),
    key: 'up',
    expected: { file: 1, scroll: 0, focus: 'panel' },
  },
  {
    name: 'Context list + down stops at the last file',
    state: at({ tab: 'context', focus: 'panel', file: 2 }),
    key: 'down',
    expected: { file: 2 },
  },
  {
    name: 'Context list + esc returns to the tab bar',
    state: at({ tab: 'context', focus: 'panel' }),
    key: 'esc',
    expected: { focus: 'tabs' },
  },
  {
    name: 'reader + esc returns to the list',
    state: at({ tab: 'context', focus: 'reader' }),
    key: 'esc',
    expected: { focus: 'panel' },
  },
  {
    name: 'reader + up at the top stays',
    state: at({ tab: 'context', focus: 'reader' }),
    key: 'up',
    expected: { focus: 'reader', scroll: 0 },
  },
  {
    name: 'reader + down scrolls',
    state: at({ tab: 'context', focus: 'reader' }),
    key: 'down',
    expected: { scroll: 1 },
  },
  {
    name: 'input + up scrolls up from the bottom',
    state: at({ tab: 'chat', focus: 'input', scroll: FOLLOW }),
    key: 'up',
    expected: { scroll: 29, focus: 'input' },
  },
  {
    name: 'input + down at the bottom follows new lines',
    state: at({ tab: 'chat', focus: 'input', scroll: 29 }),
    key: 'down',
    expected: { scroll: FOLLOW },
  },
  {
    name: 'input + esc leaves the input',
    state: at({ tab: 'chat', focus: 'input' }),
    key: 'esc',
    expected: { focus: 'tabs' },
  },
  {
    name: 'Overview tab bar + down focuses Stage times, whichever card had the focus before',
    state: at({ card: 'decisions' }),
    key: 'down',
    expected: { focus: 'panel', card: 'stageTimes' },
  },
  {
    name: 'Overview tab bar + next card stays',
    state: at({}),
    key: 'next-card',
    expected: { focus: 'tabs', card: 'stageTimes' },
  },
  {
    name: 'Links + down selects the next link',
    state: inCard('links'),
    key: 'down',
    expected: { link: 1, card: 'links', cardScroll: INITIAL_VIEW.cardScroll },
  },
  {
    name: 'Links + down stops at the last link',
    state: { ...inCard('links'), link: 1 },
    key: 'down',
    expected: { link: 1 },
  },
  {
    name: 'Links + up selects the previous link',
    state: { ...inCard('links'), link: 1 },
    key: 'up',
    expected: { link: 0, focus: 'panel' },
  },
  {
    name: 'Links without links + down scrolls one line',
    state: inCard('links'),
    key: 'down',
    context: { linkCount: 0 },
    expected: { link: 0, cardScroll: { ...INITIAL_VIEW.cardScroll, links: 1 } },
  },
  {
    name: 'Links without links + down stops at the last line',
    state: inCard('links', 5),
    key: 'down',
    context: { linkCount: 0 },
    expected: { cardScroll: { ...INITIAL_VIEW.cardScroll, links: 5 } },
  },
  {
    name: 'Brief + down scrolls one line and leaves the other cards',
    state: inCard('brief'),
    key: 'down',
    expected: { link: 0, cardScroll: { ...INITIAL_VIEW.cardScroll, brief: 1 } },
  },
  {
    name: 'Decisions + up scrolls one line from the bottom and leaves the other cards',
    state: inCard('decisions'),
    key: 'up',
    expected: { link: 0, cardScroll: { ...INITIAL_VIEW.cardScroll, decisions: 7 } },
  },
  {
    name: 'Decisions + down to the bottom follows new lines',
    state: inCard('decisions', 7),
    key: 'down',
    expected: { cardScroll: { ...INITIAL_VIEW.cardScroll, decisions: FOLLOW } },
  },
  {
    name: 'L opens the Log tab at the end of the output',
    state: at({ tab: 'context', focus: 'reader', scroll: 3 }),
    key: 'show-log',
    expected: { tab: 'log', focus: 'panel', scroll: FOLLOW },
  },
  {
    name: 'L does nothing in the Chat input',
    state: at({ tab: 'chat', focus: 'input' }),
    key: 'show-log',
    expected: { tab: 'chat', focus: 'input' },
  },
  {
    name: 'Z opens the Timing tab at the top',
    state: at({ tab: 'context', focus: 'reader', scroll: 3 }),
    key: 'show-timing',
    expected: { tab: 'timing', focus: 'panel', scroll: 0 },
  },
  {
    name: 'Z does nothing in the Chat input',
    state: at({ tab: 'chat', focus: 'input' }),
    key: 'show-timing',
    expected: { tab: 'chat', focus: 'input' },
  },
  {
    name: 'Timing + esc clears the search and keeps the focus',
    state: at({ tab: 'timing', focus: 'panel', timingSearch: 'pnpm', scroll: 4 }),
    key: 'esc',
    expected: { tab: 'timing', focus: 'panel', timingSearch: '', scroll: 0 },
  },
  {
    name: 'Timing + esc without a search focuses the tab bar',
    state: at({ tab: 'timing', focus: 'panel' }),
    key: 'esc',
    expected: { tab: 'timing', focus: 'tabs' },
  },
  {
    name: 'Timing + down scrolls the tool calls',
    state: at({ tab: 'timing', focus: 'panel' }),
    key: 'down',
    expected: { tab: 'timing', focus: 'panel', scroll: 1 },
  },
];

describe('stepFocus', () => {
  it.each(FOCUS_ROWS)('$name', ({ state, key, context, expected, closeView }) => {
    const step = stepFocus(state, key, contextOf(state, context));

    expect(step.state).toMatchObject(expected);
    expect(step.closeView).toBe(closeView ?? false);
  });
});

describe('stepFocus on the gate tab', () => {
  function stepFrom(focus: ViewState['focus'], key: FocusKey) {
    const state = at({ tab: 'gate', focus });

    return stepFocus(state, key, contextOf(state, { tabs: withGateTab(DEFAULT_TABS) }));
  }

  it('enters the options from the tab bar, and esc closes the view there', () => {
    expect(stepFrom('tabs', 'down').state).toMatchObject({ tab: 'gate', focus: 'panel' });
    expect(stepFrom('tabs', 'right').state).toMatchObject({ tab: 'overview', focus: 'tabs' });
    expect(stepFrom('tabs', 'esc').closeView).toBe(true);
  });

  it('goes back one level at a time with esc', () => {
    expect(stepFrom('input', 'esc').state).toMatchObject({ tab: 'gate', focus: 'panel' });
    expect(stepFrom('panel', 'esc')).toMatchObject({ state: { tab: 'gate', focus: 'tabs' }, closeView: false });
  });

  it.each(['panel', 'input'] as const)('leaves up and down in the %s to the pane', focus => {
    expect(stepFrom(focus, 'up').state).toEqual(at({ tab: 'gate', focus }));
    expect(stepFrom(focus, 'down').state).toEqual(at({ tab: 'gate', focus }));
  });
});

describe('gateTabFocus', () => {
  it.each([
    { tab: 'gate', focus: 'panel', held: 'none', expected: 'options' },
    { tab: 'gate', focus: 'panel', held: 'options', expected: 'options' },
    { tab: 'gate', focus: 'panel', held: 'typing', expected: 'typing' },
    { tab: 'gate', focus: 'tabs', held: 'typing', expected: 'none' },
    { tab: 'gate', focus: 'input', held: 'options', expected: 'none' },
    { tab: 'brief', focus: 'panel', held: 'typing', expected: 'none' },
  ] as const)('$tab/$focus with $held held -> $expected', ({ tab, focus, held, expected }) => {
    expect(gateTabFocus({ tab, focus }, held)).toBe(expected);
  });
});

describe('stepFocus between the Overview cards', () => {
  it.each([
    { key: 'next-card', visited: ['sentBack', 'now', 'changes', 'links', 'decisions', 'brief', 'stageTimes'] },
    { key: 'prev-card', visited: ['brief', 'decisions', 'links', 'changes', 'now', 'sentBack', 'stageTimes'] },
  ] as const)('$key visits $visited from Stage times', ({ key, visited }) => {
    let state = inCard('stageTimes');

    const cards = visited.map(() => {
      ({ state } = stepFocus(state, key, CONTEXT));

      return state.card;
    });

    expect(cards).toEqual(visited);
    expect(state).toEqual(inCard('stageTimes'));
  });

  it('scrolls a card that was not scrolled yet from the first line it shows', () => {
    const context = { ...CONTEXT, cards: { ...CONTEXT.cards, brief: { lineCount: 20, viewport: 5, scroll: 8 } } };

    const { state } = stepFocus(inCard('brief'), 'up', context);

    expect(state.cardScroll).toEqual({ ...INITIAL_VIEW.cardScroll, brief: 7 });
  });

  it.each(OVERVIEW_CARDS)('up at the top, left and right change nothing in %s', card => {
    const top = inCard(card, 0);

    (['up', 'left', 'right'] as const).forEach(key => {
      expect(stepFocus(top, key, CONTEXT).state).toEqual(top);
    });
  });

  it.each(OVERVIEW_CARDS)('esc in %s focuses the tab bar', card => {
    expect(stepFocus(inCard(card), 'esc', CONTEXT)).toMatchObject({ state: { focus: 'tabs' }, closeView: false });
  });
});

describe('stepFocus over other tabs', () => {
  const context = { ...CONTEXT, tabs: CHAT_AND_CARDS };

  it('steps to the next tab of the tree and into its first card', () => {
    const { state } = stepFocus(at({ tab: 'chat' }), 'right', context);
    expect(state).toMatchObject({ tab: 'overview', focus: 'tabs' });

    expect(stepFocus(state, 'right', context).state).toBe(state);
    expect(stepFocus(state, 'down', context).state).toMatchObject({ focus: 'panel', card: 'decisions' });
  });

  it.each([
    { key: 'next-card', from: 'links', to: 'decisions' },
    { key: 'next-card', from: 'decisions', to: 'now' },
    { key: 'prev-card', from: 'decisions', to: 'links' },
  ] as const)('$key goes from $from to $to', ({ key, from, to }) => {
    expect(stepFocus(inCard(from), key, context).state.card).toBe(to);
  });

  it('keeps the view when L has no Log to show', () => {
    const state = inCard('now');

    expect(stepFocus(state, 'show-log', context).state).toBe(state);
  });
});

describe('stepFocus between panes', () => {
  const context: FocusContext = {
    ...CONTEXT,
    tabs: FOUR_PLACES,
    others: { log: { lineCount: 100, viewport: 5 } },
  };

  const place = ({ tab, card, focus }: ViewState) => `${tab === 'overview' ? card : tab}/${focus}`;
  const forward = (state: ViewState): FocusKey => (state.tab === 'overview' ? 'next-card' : 'next-pane');
  const back = (state: ViewState): FocusKey => (state.tab === 'overview' ? 'prev-card' : 'prev-pane');

  it.each([
    { way: 'forward', keyOf: forward, order: ['links/panel', 'chat/input', 'log/panel', 'now/panel'] },
    { way: 'back', keyOf: back, order: ['log/panel', 'chat/input', 'links/panel', 'now/panel'] },
  ])('visits the panes and cards in tree order going $way, each at its scroll', ({ keyOf, order }) => {
    let state: ViewState = { ...inCard('now'), parked: { chat: 4, log: 9 } };
    const scrolls: Partial<Record<string, number>> = {};

    const visited = order.map(() => {
      ({ state } = stepFocus(state, keyOf(state), context));
      scrolls[state.tab] = state.scroll;

      return place(state);
    });

    expect(visited).toEqual(order);
    expect(scrolls).toMatchObject({ chat: 4, log: 9 });
  });

  it.each(['next-pane', 'prev-pane'] as const)('%s returns the state on a tab with one pane', key => {
    const state = at({ tab: 'brief', focus: 'panel', scroll: 3 });

    expect(stepFocus(state, key, CONTEXT).state).toBe(state);
  });

  it('expands the tools from the tab bar while Chat is on screen', () => {
    const onLog = at({ tab: 'log' });

    expect(stepFocus(onLog, 'tab', context).state.toolsExpanded).toBe(true);
    expect(stepFocus(onLog, 'tab', CONTEXT).state).toBe(onLog);
  });

  it('goes back into the pane that last had the keys', () => {
    expect(place(stepFocus(at({ tab: 'log' }), 'down', context).state)).toBe('log/panel');
  });

  it('shows the Log beside Chat with L, and keeps where Chat was', () => {
    const { state } = stepFocus(at({ tab: 'chat', scroll: 4 }), 'show-log', context);

    expect(state).toMatchObject({ tab: 'log', focus: 'panel', scroll: FOLLOW, parked: { chat: 4 } });
  });
});

describe('viewKeyScope', () => {
  it.each([
    { state: at({ tab: 'brief' }), expected: 'tabs' },
    { state: at({ focus: 'panel' }), expected: 'overview' },
    { state: at({ tab: 'brief', focus: 'panel' }), expected: 'text' },
    { state: at({ tab: 'log', focus: 'panel' }), expected: 'text' },
    { state: at({ tab: 'timing', focus: 'panel' }), expected: 'timing' },
    { state: at({ tab: 'context', focus: 'panel' }), expected: 'context' },
    { state: at({ tab: 'context', focus: 'reader' }), expected: 'reader' },
    { state: at({ tab: 'chat', focus: 'input' }), expected: 'input' },
    { state: at({ tab: 'files', focus: 'panel' }), expected: 'files' },
    { state: at({ tab: 'files', focus: 'reader' }), expected: 'diff' },
    { state: at({ tab: 'files', focus: 'input' }), expected: 'files-input' },
    { state: at({ tab: 'gate' }), expected: 'tabs' },
    { state: at({ tab: 'gate', focus: 'panel' }), expected: 'gate-tab' },
    { state: at({ tab: 'gate', focus: 'input' }), expected: 'gate-tab-prompt' },
  ])('$state.tab/$state.focus -> $expected', ({ state, expected }) => {
    expect(viewKeyScope(state)).toBe(expected);
  });
});

function wheel(button: 'down' | 'up'): MouseEvent {
  return { kind: 'wheel', button, x: 5, y: 5 };
}

const LEFT_PRESS: MouseEvent = { kind: 'press', button: 'left', x: 5, y: 5 };

function pane(id: Extract<HitTarget, { kind: 'pane' }>['pane'], row?: number): HitTarget {
  return { kind: 'pane', pane: id, row };
}

interface MouseRow {
  readonly name: string;
  readonly state: ViewState;
  readonly event: MouseEvent;
  readonly target: HitTarget | undefined;
  readonly context?: Partial<FocusContext>;
  readonly expected: Partial<ViewState>;
  readonly openUrl?: string;
}

const MOUSE_ROWS: readonly MouseRow[] = [
  {
    name: 'press on the gate panel gives its options the keys',
    state: at({ tab: 'gate' }),
    event: LEFT_PRESS,
    target: pane('gate-panel'),
    expected: { tab: 'gate', focus: 'panel' },
  },
  {
    name: 'wheel down over a text pane scrolls it without moving focus',
    state: at({ tab: 'brief' }),
    event: wheel('down'),
    target: pane('brief-text'),
    expected: { scroll: WHEEL_LINES, focus: 'tabs' },
  },
  {
    name: 'wheel up over Chat history scrolls up from the bottom',
    state: at({ tab: 'chat', scroll: FOLLOW }),
    event: wheel('up'),
    target: pane('chat-history'),
    expected: { scroll: 27 },
  },
  {
    name: 'wheel down over Chat history to the bottom follows',
    state: at({ tab: 'chat', scroll: 28 }),
    event: wheel('down'),
    target: pane('chat-history'),
    expected: { scroll: FOLLOW },
  },
  {
    name: 'wheel down over the Context reader scrolls it',
    state: at({ tab: 'context', scroll: 2 }),
    event: wheel('down'),
    target: pane('context-reader'),
    expected: { scroll: 5 },
  },
  {
    name: 'wheel down over the Brief card scrolls that card',
    state: at({}),
    event: wheel('down'),
    target: pane('overview-brief'),
    expected: { focus: 'tabs', cardScroll: { ...INITIAL_VIEW.cardScroll, brief: 3 } },
  },
  {
    name: 'wheel up over Decisions that fit keeps following new lines',
    state: at({}),
    event: wheel('up'),
    target: pane('overview-decisions'),
    context: DECISIONS_FIT,
    expected: { cardScroll: INITIAL_VIEW.cardScroll },
  },
  {
    name: 'wheel down over Decisions to the bottom follows new lines',
    state: at({ cardScroll: { ...INITIAL_VIEW.cardScroll, decisions: 6 } }),
    event: wheel('down'),
    target: pane('overview-decisions'),
    expected: { cardScroll: INITIAL_VIEW.cardScroll },
  },
  {
    name: 'wheel over a card leaves the focus on another card',
    state: inCard('brief'),
    event: wheel('up'),
    target: pane('overview-decisions'),
    expected: { focus: 'panel', card: 'brief', cardScroll: { ...INITIAL_VIEW.cardScroll, decisions: 5 } },
  },
  {
    name: 'wheel over a link scrolls the card the link is in',
    state: at({}),
    event: wheel('up'),
    target: { kind: 'link', url: 'https://a.b', linkIndex: undefined, pane: 'overview-decisions' },
    expected: { focus: 'tabs', cardScroll: { ...INITIAL_VIEW.cardScroll, decisions: 5 } },
  },
  {
    name: 'wheel down over Links without links scrolls it',
    state: at({}),
    event: wheel('down'),
    target: pane('overview-links'),
    context: { linkCount: 0 },
    expected: { focus: 'tabs', link: 0, cardScroll: { ...INITIAL_VIEW.cardScroll, links: 3 } },
  },
  {
    name: 'wheel down over Links selects the next link',
    state: at({}),
    event: wheel('down'),
    target: pane('overview-links'),
    expected: { link: 1, focus: 'tabs' },
  },
  {
    name: 'wheel down over the Context list selects the next file at its top',
    state: at({ tab: 'context', scroll: 4 }),
    event: wheel('down'),
    target: pane('context-list'),
    expected: { file: 1, scroll: 0 },
  },
  {
    name: 'wheel down over the Files list selects the next file at the top of its diff',
    state: at({ tab: 'files', scroll: 4, hunk: 1 }),
    event: wheel('down'),
    target: pane('files-list'),
    expected: { change: 1, changePath: 'b.ts', scroll: 0, hunk: 0, focus: 'tabs' },
  },
  {
    name: 'wheel down over the diff scrolls it, and the selection follows',
    state: at({ tab: 'files', focus: 'panel', scroll: 4 }),
    event: wheel('down'),
    target: pane('files-diff'),
    expected: { scroll: 7, hunk: 1, focus: 'panel' },
  },
  {
    name: 'left press on a Files row selects that file and closes the input',
    state: at({ tab: 'files', focus: 'input', scroll: 3 }),
    event: LEFT_PRESS,
    target: pane('files-list', 2),
    expected: { focus: 'panel', change: 2, changePath: 'c.ts', scroll: 0 },
  },
  {
    name: 'left press on a diff row selects its hunk in place of the pinned one and closes the input',
    state: at({ tab: 'files', focus: 'input', scroll: 3, pinnedHunk: changedHunk({ start: 1, lines: ['+a'] }) }),
    event: LEFT_PRESS,
    target: pane('files-diff', 1),
    expected: { focus: 'reader', hunk: 1, pinnedHunk: undefined, scroll: 3 },
  },
  {
    name: 'left press on the Files input keeps it focused',
    state: at({ tab: 'files', focus: 'input' }),
    event: LEFT_PRESS,
    target: pane('files-input'),
    expected: { focus: 'input' },
  },
  {
    name: 'left press on a tab selects it with the tab bar focused',
    state: at({ tab: 'brief', focus: 'panel', scroll: 5 }),
    event: LEFT_PRESS,
    target: { kind: 'tab', tab: 5 },
    expected: { tab: 'log', focus: 'tabs', scroll: 0 },
  },
  {
    name: 'left press on the Chat tab follows the bottom',
    state: at({}),
    event: LEFT_PRESS,
    target: { kind: 'tab', tab: 1 },
    expected: { tab: 'chat', focus: 'tabs', scroll: FOLLOW },
  },
  {
    name: 'left press on a text pane focuses it',
    state: at({ tab: 'brief' }),
    event: LEFT_PRESS,
    target: pane('brief-text'),
    expected: { focus: 'panel' },
  },
  {
    name: 'left press on a Context row selects that file',
    state: at({ tab: 'context', scroll: 3 }),
    event: LEFT_PRESS,
    target: pane('context-list', 2),
    expected: { focus: 'panel', file: 2, scroll: 0 },
  },
  {
    name: 'left press on the reader focuses it',
    state: at({ tab: 'context' }),
    event: LEFT_PRESS,
    target: pane('context-reader'),
    expected: { focus: 'reader' },
  },
  {
    name: 'left press on Chat history focuses the input',
    state: at({ tab: 'chat' }),
    event: LEFT_PRESS,
    target: pane('chat-history'),
    expected: { focus: 'input' },
  },
  {
    name: 'left press on the Chat input focuses it',
    state: at({ tab: 'chat' }),
    event: LEFT_PRESS,
    target: pane('chat-input'),
    expected: { focus: 'input' },
  },
  {
    name: 'left press on a link in Links selects and opens it, and focuses Links',
    state: inCard('now'),
    event: LEFT_PRESS,
    target: { kind: 'link', url: 'https://a.b/pull/6', linkIndex: 1, pane: 'overview-links' },
    expected: { link: 1, focus: 'panel', card: 'links' },
    openUrl: 'https://a.b/pull/6',
  },
  {
    name: 'left press on a link in Sent back reason opens it and focuses that card',
    state: at({ link: 1 }),
    event: LEFT_PRESS,
    target: { kind: 'link', url: 'https://example.com/x', linkIndex: undefined, pane: 'overview-sentBack' },
    expected: { link: 1, focus: 'panel', card: 'sentBack' },
    openUrl: 'https://example.com/x',
  },
  {
    name: 'left press on a link in Chat opens it and keeps focus',
    state: at({ tab: 'chat' }),
    event: LEFT_PRESS,
    target: { kind: 'link', url: 'https://example.com/x', linkIndex: undefined, pane: 'chat-history' },
    expected: { focus: 'tabs', link: 0 },
    openUrl: 'https://example.com/x',
  },
  {
    name: 'a release changes nothing',
    state: at({}),
    event: { kind: 'release', button: 'left', x: 5, y: 5 },
    target: { kind: 'tab', tab: 5 },
    expected: { tab: 'overview' },
  },
  {
    name: 'no target changes nothing',
    state: at({}),
    event: LEFT_PRESS,
    target: undefined,
    expected: { tab: 'overview', focus: 'tabs' },
  },
];

describe('stepMouse', () => {
  it.each(MOUSE_ROWS)('$name', ({ state, event, target, context, expected, openUrl }) => {
    const step = stepMouse(state, { event, target }, contextOf(state, context));

    expect(step.state).toMatchObject(expected);
    expect(step.openUrl).toBe(openUrl);
  });

  it.each(OVERVIEW_CARDS)('a left press on %s focuses it, from the tab bar or another card', card => {
    [at({}), inCard('decisions')].forEach(state => {
      const step = stepMouse(state, { event: LEFT_PRESS, target: pane(overviewPane(card)) }, CONTEXT);

      expect(step.state).toEqual({ ...state, focus: 'panel', card });
    });
  });
});

describe('stepMouse over a pane without the keys', () => {
  const context: FocusContext = {
    ...CONTEXT,
    tabs: FOUR_PLACES,
    others: { log: { lineCount: 100, viewport: 5 } },
  };

  const inChat = at({ tab: 'chat', focus: 'input', scroll: 4, parked: { log: 94 } });
  const step = (event: MouseEvent, target: HitTarget) => stepMouse(inChat, { event, target }, context);

  it('scrolls it by its own lines and leaves the focus and the other scroll', () => {
    expect(step(wheel('down'), pane('log-text')).state).toEqual({ ...inChat, parked: { log: 95 } });
  });

  it('focuses it on a press', () => {
    expect(step(LEFT_PRESS, pane('log-text')).state).toMatchObject({ tab: 'log', focus: 'panel', scroll: 94 });
    expect(step(LEFT_PRESS, pane('overview-links')).state).toMatchObject({ tab: 'overview', card: 'links' });
  });

  it('focuses it and opens the link on a press on a link', () => {
    const { state, openUrl } = step(LEFT_PRESS, {
      kind: 'link',
      url: 'https://a.b',
      linkIndex: undefined,
      pane: 'log-text',
    });

    expect(state).toMatchObject({ tab: 'log', focus: 'panel', scroll: 94, parked: { chat: 4 } });
    expect(openUrl).toBe('https://a.b');
  });

  it('scrolls the view a link is in', () => {
    const target: HitTarget = { kind: 'link', url: 'https://a.b', linkIndex: undefined, pane: 'log-text' };

    expect(step(wheel('up'), target).state).toEqual({ ...inChat, parked: { log: 91 } });
  });
});

describe('the rows of the Files tree', () => {
  const PATHS = ['lib/one.ts', 'src/two.ts'];
  /** On lib/one.ts, scrolled in its diff. Rows: lib/, one.ts, src/, two.ts. */
  const ON_FILE = at({ tab: 'files', focus: 'panel', changePath: 'lib/one.ts', scroll: 6, hunk: 1 });
  const ON_SRC = { ...ON_FILE, changeFolder: 'src/' };
  const COLLAPSED = { ...ON_SRC, collapsed: new Set(['src/']) };
  const DIFF_OF_ONE = { change: 0, changePath: 'lib/one.ts', scroll: 6, hunk: 1 };

  function contextOf(state: ViewState): FocusContext {
    return { ...CONTEXT, changeRows: rowsOf(PATHS, state), changeCount: PATHS.length };
  }

  it.each<{ name: string; state: ViewState; key: FocusKey; expected: Partial<ViewState> }>([
    {
      name: 'down goes from a file to the next folder, keeping the diff',
      state: ON_FILE,
      key: 'down',
      expected: { ...DIFF_OF_ONE, changeFolder: 'src/' },
    },
    {
      name: 'down goes from a folder to its first file',
      state: ON_SRC,
      key: 'down',
      expected: { change: 1, changePath: 'src/two.ts', changeFolder: undefined, scroll: 0, hunk: 0 },
    },
    {
      name: 'down stays on a collapsed folder at the end',
      state: COLLAPSED,
      key: 'down',
      expected: { ...DIFF_OF_ONE, changeFolder: 'src/', focus: 'panel' },
    },
    {
      name: 'up goes from a folder to the file above, where its diff was',
      state: ON_SRC,
      key: 'up',
      expected: { ...DIFF_OF_ONE, changeFolder: undefined },
    },
    {
      name: 'up on the first folder returns to the tab bar',
      state: { ...ON_FILE, changeFolder: 'lib/' },
      key: 'up',
      expected: { focus: 'tabs', changeFolder: 'lib/' },
    },
    {
      name: 'right expands a collapsed folder and stays on it',
      state: COLLAPSED,
      key: 'right',
      expected: { ...DIFF_OF_ONE, changeFolder: 'src/', collapsed: new Set(), focus: 'panel' },
    },
    {
      name: 'right steps into an expanded folder',
      state: ON_SRC,
      key: 'right',
      expected: { change: 1, changeFolder: undefined, focus: 'panel' },
    },
    {
      name: 'esc clears a search first and keeps the focus',
      state: { ...ON_FILE, changeSearch: 'one' },
      key: 'esc',
      expected: { ...DIFF_OF_ONE, changeSearch: '', focus: 'panel' },
    },
  ])('$name', ({ state, key, expected }) => {
    expect(stepFocus(state, key, contextOf(state))).toEqual({
      state: expect.objectContaining(expected) as ViewState,
      closeView: false,
    });
  });

  it.each([
    { name: 'the wheel moves over folders', event: wheel('down'), target: pane('files-list') },
    { name: 'a press selects a folder and does not collapse it', event: LEFT_PRESS, target: pane('files-list', 2) },
  ])('$name', ({ event, target }) => {
    expect(stepMouse(ON_FILE, { event, target }, contextOf(ON_FILE)).state).toEqual(ON_SRC);
  });

  it('a press below the rows keeps the cursor', () => {
    const step = stepMouse(ON_SRC, { event: LEFT_PRESS, target: pane('files-list') }, contextOf(ON_SRC));

    expect(step.state).toEqual(ON_SRC);
  });

  it('a press on the diff gives it the keys while a search matches nothing', () => {
    const state = { ...ON_FILE, changeSearch: 'zebra' };

    expect(stepMouse(state, { event: LEFT_PRESS, target: pane('files-diff', 1) }, contextOf(state)).state.focus).toBe(
      'reader'
    );
  });
});

describe('the Files tab without changed files', () => {
  it('keeps the focus on a press over the diff', () => {
    const step = stepMouse(
      at({ tab: 'files' }),
      { event: LEFT_PRESS, target: pane('files-diff') },
      { ...CONTEXT, changeRows: [], changeCount: 0 }
    );

    expect(step.state.focus).toBe('tabs');
  });
});
