import { describe, expect, it } from 'vitest';

import {
  BRIEF_TAB,
  CHAT_TAB,
  clampScroll,
  FOLLOW,
  INITIAL_VIEW,
  LOG_TAB,
  moveLink,
  OVERVIEW_TAB,
  resolveView,
  scrollBy,
  showFile,
  stepTab,
  tabId,
  tabLabel,
  viewTabs,
  type ViewState,
  type ViewTab,
} from './task-view-state.js';

const PLAN_TAB: ViewTab = { kind: 'file', name: 'plan.md' };
const TABS = viewTabs(['brief.md', 'plan.md']);

function onPlan(scroll: number): ViewState {
  return { ...INITIAL_VIEW, tab: PLAN_TAB, scroll };
}

describe('viewTabs', () => {
  it('orders Overview, Chat, Brief, the other files, then Log', () => {
    expect(TABS.map(tabLabel)).toEqual(['Overview', 'Chat', 'Brief', 'plan.md', 'Log']);
  });

  it('gives each tab a stable id', () => {
    expect(TABS.map(tabId)).toEqual(['overview', 'chat', 'brief', 'file:plan.md', 'log']);
  });
});

describe('stepTab', () => {
  it('moves one tab and resets the scroll', () => {
    expect(stepTab(onPlan(4), TABS, 1)).toEqual({ ...INITIAL_VIEW, tab: LOG_TAB });
    expect(stepTab(onPlan(4), TABS, -1)).toEqual({ ...INITIAL_VIEW, tab: BRIEF_TAB });
  });

  it('opens Chat at the bottom, following new lines', () => {
    expect(stepTab(INITIAL_VIEW, TABS, 1)).toEqual({ ...INITIAL_VIEW, tab: CHAT_TAB, scroll: FOLLOW });
  });

  it('clamps at both ends', () => {
    expect(stepTab(INITIAL_VIEW, TABS, -1)).toBe(INITIAL_VIEW);
    const onLog: ViewState = { ...INITIAL_VIEW, tab: LOG_TAB };
    expect(stepTab(onLog, TABS, 1)).toBe(onLog);
  });
});

describe('scrollBy', () => {
  it('clamps to [0, lineCount - viewport]', () => {
    expect(scrollBy(onPlan(0), { delta: -1, lineCount: 40, viewport: 15 }).scroll).toBe(0);
    expect(scrollBy(onPlan(0), { delta: 1, lineCount: 40, viewport: 15 }).scroll).toBe(1);
    expect(scrollBy(onPlan(25), { delta: 1, lineCount: 40, viewport: 15 }).scroll).toBe(25);
  });

  it('does nothing when the text fits the viewport', () => {
    expect(scrollBy(onPlan(0), { delta: 1, lineCount: 15, viewport: 15 }).scroll).toBe(0);
  });

  it('does nothing on Overview', () => {
    expect(scrollBy(INITIAL_VIEW, { delta: 1, lineCount: 40, viewport: 15 })).toBe(INITIAL_VIEW);
  });

  it('clamps a stale offset before stepping', () => {
    expect(scrollBy(onPlan(25), { delta: -1, lineCount: 20, viewport: 15 }).scroll).toBe(4);
  });

  it('stops following on Chat when scrolled up and follows again at the bottom', () => {
    const following: ViewState = { ...INITIAL_VIEW, tab: CHAT_TAB, scroll: FOLLOW };

    const up = scrollBy(following, { delta: -1, lineCount: 40, viewport: 15 });
    expect(up.scroll).toBe(24);
    expect(scrollBy(up, { delta: 1, lineCount: 40, viewport: 15 }).scroll).toBe(FOLLOW);
  });
});

describe('clampScroll', () => {
  it('keeps the offset inside the text', () => {
    expect(clampScroll(-3, 40, 15)).toBe(0);
    expect(clampScroll(30, 40, 15)).toBe(25);
    expect(clampScroll(FOLLOW, 40, 15)).toBe(25);
    expect(clampScroll(3, 10, 15)).toBe(0);
  });
});

describe('moveLink', () => {
  it('moves the selected link, clamped to the list', () => {
    expect(moveLink(INITIAL_VIEW, 1, 3).link).toBe(1);
    expect(moveLink(INITIAL_VIEW, -1, 3).link).toBe(0);
    expect(moveLink({ ...INITIAL_VIEW, link: 2 }, 1, 3).link).toBe(2);
    expect(moveLink(INITIAL_VIEW, 1, 0).link).toBe(0);
  });
});

describe('resolveView', () => {
  it('keeps a tab that still exists', () => {
    expect(resolveView(onPlan(3), TABS)).toEqual(onPlan(3));
  });

  it('falls back to Overview when the file tab disappears', () => {
    expect(resolveView(onPlan(3), viewTabs([]))).toEqual(INITIAL_VIEW);
  });
});

describe('showFile', () => {
  it('shows the file tab with the scroll at the top', () => {
    expect(showFile({ ...onPlan(3), tab: LOG_TAB }, TABS, 'plan.md')).toEqual(onPlan(0));
  });

  it('maps brief.md to the Brief tab', () => {
    expect(showFile(INITIAL_VIEW, TABS, 'brief.md').tab).toEqual(BRIEF_TAB);
  });

  it('keeps the current tab for a missing or undefined file', () => {
    expect(showFile(onPlan(3), TABS, 'design.md')).toEqual(onPlan(3));
    expect(showFile(INITIAL_VIEW, TABS, undefined)).toBe(INITIAL_VIEW);
  });
});

describe('tabLabel', () => {
  it('names the fixed tabs', () => {
    expect([OVERVIEW_TAB, CHAT_TAB, BRIEF_TAB, LOG_TAB].map(tabLabel)).toEqual(['Overview', 'Chat', 'Brief', 'Log']);
  });
});
