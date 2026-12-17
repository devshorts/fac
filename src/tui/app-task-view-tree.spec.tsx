import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { LayoutNode, UiLayout } from './layout/layout-schema.js';

import { changedFile, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import { agentRun, taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { column, pane, row } from '../testing/layout-trees.js';
import { numberedLines } from '../testing/numbered-lines.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { DEFAULT_LAYOUT } from './layout/default-layout.js';
import { OVERVIEW_CARD_SPECS } from './task-view/overview-card-specs.js';
import { WHEEL_LINES } from './task-view/task-view-focus.js';

type Tab = readonly [string, LayoutNode];

const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const TITLES = OVERVIEW_CARD_SPECS.map(({ title }) => title);

const CHAT: Tab = ['Chat', pane('chat')];
const LOG: Tab = ['Log', pane('log')];
const BRIEF: Tab = ['Brief', pane('brief')];
const NOTES: Tab = ['Notes', pane('context')];
const FILES: Tab = ['Files', pane('files')];
const THREE_CARDS: Tab = ['Overview', row(column(pane('decisions'), pane('now')), pane('links'))];

function treeOf(...tabs: readonly Tab[]): UiLayout {
  return {
    ...DEFAULT_LAYOUT,
    taskView: { type: 'tabs', children: tabs.map(([label, node]) => ({ label, node })) },
  };
}

const DECISIONS = numberedLines(60, 'decision')
  .map(text => `- ${text} (designer)\n`)
  .join('');

/** The TUI over `view`, with sixty log lines, a brief and sixty decisions; closed when the test ends. */
async function started(
  layout: UiLayout,
  {
    view = taskView('T-001', { status: 'running', runs: [PLAN_RUN] }),
    ...options
  }: TuiHarnessOptions & {
    view?: TaskView;
  } = {}
): Promise<TuiHarness> {
  const h = TuiHarness.create([view], { layout, ...options });

  onTestFinished(() => {
    h.dispose();
  });

  h.writeTaskFile('T-001', 'brief.md', 'THE BRIEF');
  h.writeTaskFile('T-001', 'decisions.md', DECISIONS);
  h.writeRunLog('T-001', PLAN_RUN, numberedLines(60, 'turn'));
  await h.start();

  return h;
}

/** The titles of the cards on screen. */
function cardsShown(h: TuiHarness): string[] {
  return TITLES.filter(title => h.frame().includes(`│ ${title} `));
}

function focusedCards(h: TuiHarness): string[] {
  return cardsShown(h).filter(title => h.isCardFocused(title));
}

/** The number of the first log line shown. */
function firstLine(h: TuiHarness): number {
  return Number(/lines (\d+)-/.exec(h.frame())?.[1]);
}

describe('a task view drawn from another tree', () => {
  it('draws the tabs of another tree', async () => {
    const h = await started(treeOf(LOG, CHAT, NOTES));
    await h.press(KEYS.enter);
    expect(h.activeTab()).toBe('Log');
    expect(h.tabCue()).toBe('tabs');
    expect(h.frame()).toMatch(/^ Log {2,3}Chat {2,3}Notes \(2\) *$/m);

    await h.press('l');
    expect(h.activeTab()).toBe('Chat');
    await h.press('l');
    expect(h.activeTab()).toBe('Notes (2)');
    expect(h.frame()).toContain('THE BRIEF');
    await h.press('l');
    expect(h.activeTab()).toBe('Notes (2)');

    await h.click(h.tabCell('log', 2));

    expect(h.activeTab()).toBe('Log');
    expect(firstLine(h)).toBe(1);
  });

  it('draws the cards of another tree', async () => {
    const h = await started(treeOf(THREE_CARDS, CHAT), { size: { columns: 120, rows: 40 } });
    await h.press(KEYS.enter);
    expect(cardsShown(h)).toEqual(['Now', 'Links', 'Decisions']);
    expect(h.cardHeading('Decisions')).toEqual({ x: 2, y: h.cardHeading('Links').y });
    expect(h.cardHeading('Links').x).toBe(62);
    expect(h.cardHeading('Now').y).toBeGreaterThan(h.cardHeading('Decisions').y);

    const visited: string[][] = [];

    for (const key of [KEYS.down, KEYS.tab, KEYS.tab, KEYS.tab]) {
      await h.press(key);
      visited.push(focusedCards(h));
    }
    expect(visited).toEqual([['Decisions'], ['Now'], ['Links'], ['Decisions']]);

    await h.click(h.cardHeading('Links'));
    expect(focusedCards(h)).toEqual(['Links']);

    expect(h.frame()).toContain('decision 60');
    const now = h.cardHeading('Now');
    await h.wheel('up', h.cardHeading('Decisions'));
    expect(h.frame()).not.toContain('decision 60');
    expect(h.frame()).toContain(`decision ${60 - WHEEL_LINES}`);
    expect(h.cardHeading('Now')).toEqual(now);
    expect(focusedCards(h)).toEqual(['Links']);
  });

  it('names the one tab of a task view without tabs', async () => {
    const h = await started({ ...DEFAULT_LAYOUT, taskView: pane('chat') });

    await h.press(KEYS.enter);

    expect(h.activeTab()).toBe('Task');
    expect(h.frame()).toContain('turn 60');
  });

  it('cuts the tab strip at the edge of the terminal', async () => {
    const wide = 'x'.repeat(70);
    const h = await started(treeOf([wide, pane('chat')], [`${wide}y`, pane('log')]));
    await h.press(KEYS.enter);
    const { length } = h.frame().split('\n');

    await h.press('l');

    expect(h.frame()).toContain('lines 1-');
    expect(h.frame().split('\n')).toHaveLength(length);

    expect(
      Math.max(
        ...h
          .frame()
          .split('\n')
          .map(text => text.length)
      )
    ).toBe(100);
  });

  it('says so when L has no Log to show', async () => {
    const h = await started(treeOf(THREE_CARDS, CHAT));
    await h.press(KEYS.enter, KEYS.down, KEYS.tab, 'L');

    expect(h.statusRow()).toContain('The layout has no Log view.');
    expect(h.activeTab()).toBe('Overview');
    expect(focusedCards(h)).toEqual(['Now']);
  });
});

describe('a task view tree that changes while the TUI runs', () => {
  /** Too short for the tail of the log. */
  const SHORT = { size: { columns: 100, rows: 18 } };

  it('keeps the view, scroll and chat draft when the tree changes', async () => {
    const h = await started(treeOf(THREE_CARDS, CHAT, LOG), SHORT);
    await h.press(KEYS.enter, 'l', KEYS.down);
    await h.type('half a thought');

    await h.setLayout(treeOf(LOG, CHAT, THREE_CARDS));
    expect(h.activeTab()).toBe('Chat');
    await h.type(' goes on');
    expect(h.frame()).toContain('half a thought goes on');

    await h.press(KEYS.esc, 'h', KEYS.down, 'j', 'j', 'j', 'j');
    expect(h.activeTab()).toBe('Log');
    expect(firstLine(h)).toBe(5);

    await h.setLayout(treeOf(THREE_CARDS, CHAT, LOG));
    expect(h.activeTab()).toBe('Log');
    expect(h.tabCue()).toBe('panel');
    expect(firstLine(h)).toBe(5);
  });

  it.each([
    { first: 'Overview', tabs: [THREE_CARDS, CHAT] },
    { first: 'Files', tabs: [FILES, CHAT] },
  ])('shows $first while the Log is hidden, then the Log where it was', async ({ first, tabs }) => {
    const h = await started(treeOf(LOG, CHAT), SHORT);
    h.app.changeSet.mockResolvedValue(sampleChangeSet([changedFile('a.ts')]));
    await h.press(KEYS.enter, KEYS.down, 'j', 'j', 'j', 'j');
    expect(firstLine(h)).toBe(5);

    await h.setLayout(treeOf(...tabs));
    expect(h.activeTab()).toBe(first);
    expect(h.tabCue()).toBe('tabs');

    await h.setLayout(treeOf(...tabs, LOG));
    expect(h.activeTab()).toBe('Log');
    expect(firstLine(h)).toBe(5);
  });
});

describe('approving a gate whose file has no tab of its own', () => {
  const WRITER = { name: 'writer', description: 'Writes', prompt: 'You write.', writes: ['brief.md'] };

  const CONFIG = {
    ...tuiTestConfig(),
    workflow: EngineFixtures.workflow({
      stages: [{ name: 'scope', description: 'Write', persona: WRITER.name, gate: 'human' }],
    }),
    personas: EngineFixtures.personasByName([WRITER]),
  };

  it.each([
    { hidden: 'Brief', tabs: [LOG, CHAT, NOTES], shown: 'Notes (2)', brief: true },
    { hidden: 'Brief and Context', tabs: [LOG, CHAT], shown: 'Log', brief: false },
    { hidden: 'Context', tabs: [LOG, CHAT, BRIEF], shown: 'Brief', brief: true },
  ])('approves with $hidden hidden', async ({ tabs, shown, brief }) => {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'scope', runs: [PLAN_RUN] });
    const h = await started(treeOf(...tabs), { view, config: CONFIG });

    await h.press('a');
    expect(h.statusRow()).toContain('Approve scope for T-001? y/n');
    expect(h.activeTab()).toBe(shown);
    expect(h.frame().includes('THE BRIEF')).toBe(brief);

    await h.press('y');
    expect(h.app.approve).toHaveBeenCalledTimes(1);
  });
});
