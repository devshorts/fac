import { describe, expect, it } from 'vitest';

import type { HitTarget } from '../hit-regions.js';
import type { MouseEvent } from '../terminal/mouse-events.js';

import {
  type FocusContext,
  type FocusKey,
  type MouseContext,
  stepFocus,
  stepMouse,
  viewKeyScope,
  WHEEL_LINES,
} from './task-view-focus.js';
import { CHANGE_LINE_CAP, FOLLOW, INITIAL_VIEW, type ViewState } from './task-view-state.js';

const CONTEXT: FocusContext = {
  fileCount: 3,
  changePaths: ['a.ts', 'b.ts', 'c.ts'],
  hunkRows: [0, 6, 20],
  linkCount: 2,
  lineCount: 40,
  viewport: 10,
};

function at(overrides: Partial<ViewState>): ViewState {
  return { ...INITIAL_VIEW, ...overrides };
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
    name: 'tab bar + right on Log stays',
    state: at({ tab: 'log' }),
    key: 'right',
    expected: { tab: 'log', focus: 'tabs' },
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
    context: { changePaths: [] },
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
    name: 'Overview link 0 + up returns to the tab bar',
    state: at({ focus: 'panel' }),
    key: 'up',
    expected: { focus: 'tabs', link: 0 },
  },
  { name: 'Overview + down selects the next link', state: at({ focus: 'panel' }), key: 'down', expected: { link: 1 } },
  {
    name: 'Overview + down stops at the last link',
    state: at({ focus: 'panel', link: 1 }),
    key: 'down',
    expected: { link: 1 },
  },
  {
    name: 'Overview link 1 + up selects link 0',
    state: at({ focus: 'panel', link: 1 }),
    key: 'up',
    expected: { link: 0, focus: 'panel' },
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
];

describe('stepFocus', () => {
  it.each(FOCUS_ROWS)('$name', ({ state, key, context, expected, closeView }) => {
    const step = stepFocus(state, key, { ...CONTEXT, ...context });

    expect(step.state).toMatchObject(expected);
    expect(step.closeView).toBe(closeView ?? false);
  });
});

describe('viewKeyScope', () => {
  it.each([
    { state: at({ tab: 'brief' }), expected: 'tabs' },
    { state: at({ focus: 'panel' }), expected: 'overview' },
    { state: at({ tab: 'brief', focus: 'panel' }), expected: 'text' },
    { state: at({ tab: 'log', focus: 'panel' }), expected: 'text' },
    { state: at({ tab: 'context', focus: 'panel' }), expected: 'context' },
    { state: at({ tab: 'context', focus: 'reader' }), expected: 'reader' },
    { state: at({ tab: 'chat', focus: 'input' }), expected: 'input' },
    { state: at({ tab: 'files', focus: 'panel' }), expected: 'files' },
    { state: at({ tab: 'files', focus: 'reader' }), expected: 'diff' },
    { state: at({ tab: 'files', focus: 'input' }), expected: 'files-input' },
  ])('$state.tab/$state.focus -> $expected', ({ state, expected }) => {
    expect(viewKeyScope(state)).toBe(expected);
  });
});

const MOUSE_CONTEXT: MouseContext = {
  ...CONTEXT,
  cards: {
    brief: { lineCount: 20, viewport: 5 },
    decisions: { lineCount: 3, viewport: 4 },
    liveChat: { lineCount: 30, viewport: 10 },
  },
};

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
  readonly expected: Partial<ViewState>;
  readonly openUrl?: string;
}

const MOUSE_ROWS: readonly MouseRow[] = [
  {
    name: 'wheel down over a text pane scrolls it without moving focus',
    state: at({ tab: 'brief' }),
    event: wheel('down'),
    target: pane('text'),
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
    expected: { cardScroll: { brief: 3, decisions: FOLLOW, liveChat: FOLLOW } },
  },
  {
    name: 'wheel up over Live chat scrolls it up from the bottom',
    state: at({}),
    event: wheel('up'),
    target: pane('overview-live-chat'),
    expected: { cardScroll: { brief: 0, decisions: FOLLOW, liveChat: 17 } },
  },
  {
    name: 'wheel up over Decisions that fit stays at the top',
    state: at({}),
    event: wheel('up'),
    target: pane('overview-decisions'),
    expected: { cardScroll: { brief: 0, decisions: 0, liveChat: FOLLOW } },
  },
  {
    name: 'wheel down over Artifacts selects the next link',
    state: at({}),
    event: wheel('down'),
    target: pane('overview-artifacts'),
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
    name: 'left press on a diff row selects its hunk and closes the input',
    state: at({ tab: 'files', focus: 'input', scroll: 3 }),
    event: LEFT_PRESS,
    target: pane('files-diff', 1),
    expected: { focus: 'reader', hunk: 1, scroll: 3 },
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
    target: { kind: 'tab', tab: 'log' },
    expected: { tab: 'log', focus: 'tabs', scroll: 0 },
  },
  {
    name: 'left press on the Chat tab follows the bottom',
    state: at({}),
    event: LEFT_PRESS,
    target: { kind: 'tab', tab: 'chat' },
    expected: { tab: 'chat', focus: 'tabs', scroll: FOLLOW },
  },
  {
    name: 'left press on a text pane focuses it',
    state: at({ tab: 'brief' }),
    event: LEFT_PRESS,
    target: pane('text'),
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
    name: 'left press on an Overview card focuses the panel',
    state: at({}),
    event: LEFT_PRESS,
    target: pane('overview-decisions'),
    expected: { focus: 'panel' },
  },
  {
    name: 'left press on an Artifacts link selects and opens it',
    state: at({}),
    event: LEFT_PRESS,
    target: { kind: 'link', url: 'https://a.b/pull/6', linkIndex: 1 },
    expected: { link: 1, focus: 'panel' },
    openUrl: 'https://a.b/pull/6',
  },
  {
    name: 'left press on a link in Chat opens it and keeps focus',
    state: at({ tab: 'chat' }),
    event: LEFT_PRESS,
    target: { kind: 'link', url: 'https://example.com/x', linkIndex: undefined },
    expected: { focus: 'tabs', link: 0 },
    openUrl: 'https://example.com/x',
  },
  {
    name: 'a release changes nothing',
    state: at({}),
    event: { kind: 'release', button: 'left', x: 5, y: 5 },
    target: { kind: 'tab', tab: 'log' },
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
  it.each(MOUSE_ROWS)('$name', ({ state, event, target, expected, openUrl }) => {
    const step = stepMouse(state, { event, target }, MOUSE_CONTEXT);

    expect(step.state).toMatchObject(expected);
    expect(step.openUrl).toBe(openUrl);
  });
});

describe('the Files tab without changed files', () => {
  it('keeps the focus on a press over the diff', () => {
    const step = stepMouse(
      at({ tab: 'files' }),
      { event: LEFT_PRESS, target: pane('files-diff') },
      { ...MOUSE_CONTEXT, changePaths: [] }
    );

    expect(step.state.focus).toBe('tabs');
  });
});
