import { describe, expect, it } from 'vitest';

import type { LayoutNode, UiLayout } from '../layout/layout-schema.js';

import { column, DEFAULT_TABS, pane, row } from '../../testing/layout-trees.js';
import { DEFAULT_LAYOUT } from '../layout/default-layout.js';
import { WIDGET_IDS, WIDGETS } from '../layout/widget-catalog.js';
import { FOLLOW, INITIAL_VIEW, type ViewState } from './task-view-state.js';
import {
  cardOfWidget,
  firstView,
  holdsView,
  placeView,
  showFile,
  shownCards,
  shownTabIndex,
  showTab,
  tabStripCells,
  type TaskViewTabs,
  taskViewTabs,
} from './task-view-tabs.js';

function layoutOf(taskView: UiLayout['taskView']): UiLayout {
  return { ...DEFAULT_LAYOUT, taskView };
}

function tabsOf(...children: readonly (readonly [string, LayoutNode])[]): TaskViewTabs {
  return taskViewTabs(layoutOf({ type: 'tabs', children: children.map(([label, node]) => ({ label, node })) }));
}

const CHAT = ['Chat', pane('chat')] as const;
const LOG = ['Log', pane('log')] as const;
const CARDS = ['Cards', row(column(pane('decisions'), pane('now')), pane('links'))] as const;

describe('taskViewTabs', () => {
  it('reads the default tabs, with the Overview cards in tree order', () => {
    expect(DEFAULT_TABS.map(tab => tab.label)).toEqual(['Overview', 'Chat', 'Brief', 'Context', 'Files', 'Log']);

    expect(DEFAULT_TABS.slice(1).map(tab => tab.pane)).toEqual(
      ['chat', 'brief', 'context', 'files', 'log'].map(view => ({ kind: 'view', view }))
    );

    expect(shownCards(DEFAULT_TABS, INITIAL_VIEW)?.cards).toEqual([
      'stageTimes',
      'sentBack',
      'now',
      'changes',
      'links',
      'decisions',
      'brief',
    ]);
  });

  it('labels a task view without tabs Task', () => {
    expect(taskViewTabs(layoutOf(pane('chat')))).toEqual([{ label: 'Task', pane: { kind: 'view', view: 'chat' } }]);
  });

  it('keeps control sequences in a label out of the terminal', () => {
    expect(tabsOf(['\u001B[31mTalk', pane('chat')])[0].label).toBe('Talk');
  });

  it.each([
    { tree: 'a view beside another', taskView: row(pane('chat'), pane('log')) },
    { tree: 'a view beside a card', taskView: column(pane('now'), pane('chat')) },
    { tree: 'no chat', taskView: pane('log') },
    { tree: 'no tabs', taskView: { type: 'tabs' as const, children: [] } },
  ])('throws on $tree', ({ taskView }) => {
    expect(() => taskViewTabs(layoutOf(taskView))).toThrow('task view layout');
  });
});

describe('cardOfWidget', () => {
  it('names the card of a card widget only', () => {
    expect(cardOfWidget('brief-card')).toBe('brief');
    expect(cardOfWidget('brief')).toBeUndefined();
  });

  it('knows every widget that may share a tab, and no other', () => {
    const sharing = WIDGET_IDS.filter(id => WIDGETS[id].sharesTab);

    expect(WIDGET_IDS.filter(id => cardOfWidget(id) !== undefined)).toEqual(sharing);
  });
});

describe('the shown tab', () => {
  const tabs = tabsOf(CHAT, ['Times', pane('stage-times')], CARDS);

  it('is the one that holds the view, or the card on Overview', () => {
    expect(shownTabIndex(tabs, { tab: 'chat', card: 'now' })).toBe(0);
    expect(shownTabIndex(tabs, { tab: 'overview', card: 'now' })).toBe(2);
    expect(shownTabIndex(tabs, { tab: 'overview', card: 'brief' })).toBeUndefined();
    expect(shownTabIndex(tabs, { tab: 'log', card: 'now' })).toBeUndefined();
  });

  it('has cards only where the tree puts them', () => {
    expect(shownCards(tabs, { tab: 'overview', card: 'links' })?.cards).toEqual(['decisions', 'now', 'links']);
    expect(shownCards(tabs, { tab: 'chat', card: 'links' })).toBeUndefined();
  });

  it('holds a view or not', () => {
    expect(holdsView(tabs, 'chat')).toBe(true);
    expect(holdsView(tabs, 'log')).toBe(false);
  });
});

describe('showTab', () => {
  const tabs = tabsOf(LOG, CHAT, CARDS);
  const onLog: ViewState = { ...INITIAL_VIEW, tab: 'log', scroll: 7, hunk: 2 };

  it('returns the state on the tab that already shows', () => {
    expect(showTab(onLog, tabs, 0)).toBe(onLog);
  });

  it('starts another tab at its top, Chat at its end and cards at the first', () => {
    expect(showTab(onLog, tabs, 1)).toMatchObject({ tab: 'chat', scroll: FOLLOW, hunk: 0 });
    expect(showTab(onLog, tabs, 2)).toMatchObject({ tab: 'overview', card: 'decisions', scroll: 0, hunk: 0 });
  });

  it('returns the state for a tab that does not exist', () => {
    expect(showTab(onLog, tabs, 3)).toBe(onLog);
  });

  it('opens a task on the first tab', () => {
    expect(firstView(DEFAULT_TABS)).toBe(INITIAL_VIEW);
    expect(firstView(tabs)).toEqual({ ...INITIAL_VIEW, tab: 'log' });
  });
});

describe('placeView', () => {
  it('returns the state while the tree shows its view', () => {
    const state: ViewState = { ...INITIAL_VIEW, tab: 'log', focus: 'panel', scroll: 7 };

    expect(placeView(state, tabsOf(CHAT, LOG))).toBe(state);
  });

  it('shows the first tab, with the tab bar focused, when the view is hidden', () => {
    const state: ViewState = { ...INITIAL_VIEW, tab: 'brief', focus: 'panel', scroll: 7 };

    expect(placeView(state, tabsOf(LOG, CHAT))).toEqual({ ...state, tab: 'log', focus: 'tabs', scroll: 0 });
  });

  it('shows the first tab with cards when the card is hidden, else the first tab', () => {
    const state: ViewState = { ...INITIAL_VIEW, focus: 'panel', card: 'brief' };

    expect(placeView(state, tabsOf(CHAT, CARDS))).toMatchObject({ tab: 'overview', card: 'decisions', focus: 'tabs' });
    expect(placeView(state, tabsOf(CHAT))).toMatchObject({ tab: 'chat', focus: 'tabs' });
  });
});

describe('showFile', () => {
  const names = ['plan.md', 'brief.md', 'design.md'];

  it('shows brief.md on the Brief tab at the top', () => {
    const state: ViewState = { ...INITIAL_VIEW, scroll: 7 };

    expect(showFile(state, DEFAULT_TABS, { names, name: 'brief.md' })).toEqual({
      ...INITIAL_VIEW,
      tab: 'brief',
      focus: 'panel',
      scroll: 0,
    });
  });

  it.each([
    { name: 'design.md', tabs: DEFAULT_TABS, file: 2 },
    { name: 'brief.md', tabs: tabsOf(CHAT, ['Notes', pane('context')]), file: 1 },
  ])('selects $name on the Context view with the list focused', ({ name, tabs, file }) => {
    expect(showFile(INITIAL_VIEW, tabs, { names, name })).toEqual({
      ...INITIAL_VIEW,
      tab: 'context',
      focus: 'panel',
      file,
      scroll: 0,
    });
  });

  it.each([
    { file: 'a missing file', tabs: DEFAULT_TABS, name: 'review.md' },
    { file: 'no file', tabs: DEFAULT_TABS, name: undefined },
    { file: 'brief.md without Brief and Context', tabs: tabsOf(CHAT), name: 'brief.md' },
    { file: 'another file without Context', tabs: tabsOf(CHAT, ['Brief', pane('brief')]), name: 'design.md' },
  ])('keeps the state for $file', ({ tabs, name }) => {
    expect(showFile(INITIAL_VIEW, tabs, { names, name })).toBe(INITIAL_VIEW);
  });
});

describe('tabStripCells', () => {
  it('pads each label with a space on both sides and separates cells by one space', () => {
    expect(tabStripCells(DEFAULT_TABS, 9)).toEqual([
      { tab: 0, label: 'Overview', start: 0, width: 10 },
      { tab: 1, label: 'Chat', start: 11, width: 6 },
      { tab: 2, label: 'Brief', start: 18, width: 7 },
      { tab: 3, label: 'Context (9)', start: 26, width: 13 },
      { tab: 4, label: 'Files', start: 40, width: 7 },
      { tab: 5, label: 'Log', start: 48, width: 5 },
    ]);
  });

  it('fits one line at 80 columns', () => {
    const last = tabStripCells(DEFAULT_TABS, 99).at(-1);

    expect((last?.start ?? 0) + (last?.width ?? 0)).toBeLessThanOrEqual(80);
  });

  it('counts the files on the tab with the Context view and the columns of wide characters', () => {
    expect(tabStripCells(tabsOf(['\u8a18\u9332', pane('context')], CHAT), 2)).toEqual([
      { tab: 0, label: '\u8a18\u9332 (2)', start: 0, width: 10 },
      { tab: 1, label: 'Chat', start: 11, width: 6 },
    ]);
  });
});
