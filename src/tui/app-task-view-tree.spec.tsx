import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { UiLayout } from './layout/layout-schema.js';

import { changedFile, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import { agentRun, taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { column, type LabelledNode, pane, row, treeOf } from '../testing/layout-trees.js';
import { numberedLines } from '../testing/numbered-lines.js';
import { KEYS, type RunTurn, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { DEFAULT_LAYOUT } from './layout/default-layout.js';
import { OVERVIEW_CARD_SPECS } from './task-view/overview-card-specs.js';
import { WHEEL_LINES } from './task-view/task-view-focus.js';

const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const TITLES = OVERVIEW_CARD_SPECS.map(({ title }) => title);

const CHAT: LabelledNode = ['Chat', pane('chat')];
const LOG: LabelledNode = ['Log', pane('log')];
const BRIEF: LabelledNode = ['Brief', pane('brief')];
const NOTES: LabelledNode = ['Notes', pane('context')];
const FILES: LabelledNode = ['Files', pane('files')];
const THREE_CARDS: LabelledNode = ['Overview', row(column(pane('decisions'), pane('now')), pane('links'))];

const DECISIONS = numberedLines(60, 'decision')
  .map(text => `- ${text} (designer)\n`)
  .join('');

/** The TUI over `view`, with sixty log lines, a brief and sixty decisions; closed when the test ends. */
async function started(
  layout: UiLayout,
  {
    view = taskView('T-001', { status: 'running', runs: [PLAN_RUN] }),
    brief = 'THE BRIEF',
    turns = numberedLines(60, 'turn'),
    ...options
  }: TuiHarnessOptions & {
    view?: TaskView;
    brief?: string;
    turns?: readonly RunTurn[];
  } = {}
): Promise<TuiHarness> {
  const h = TuiHarness.create([view], { layout, ...options });

  onTestFinished(() => {
    h.dispose();
  });

  h.writeTaskFile('T-001', 'brief.md', brief);
  h.writeTaskFile('T-001', 'decisions.md', DECISIONS);
  h.writeRunLog('T-001', PLAN_RUN, turns);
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

/** The number of the first line shown of each Log, Brief and reader, as they lie on the screen. */
function firstLines(h: TuiHarness): number[] {
  return [...h.frame().matchAll(/lines (\d+)-/g)].map(([, line]) => Number(line));
}

function firstLine(h: TuiHarness): number | undefined {
  return firstLines(h)[0];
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

  it("scrolls the gate's file beside the Log", async () => {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'scope', runs: [PLAN_RUN] });
    const brief = numberedLines(60, 'step').join('\n\n');
    const layout = treeOf(['Work', row(pane('log'), pane('brief'))], CHAT);
    const h = await started(layout, { view, brief, config: CONFIG, size: { columns: 100, rows: 18 } });

    await h.press('a');
    expect(h.statusRow()).toContain('Approve scope for T-001? y/n');
    expect(firstLines(h)).toEqual([1, 1]);

    await h.press('j');
    expect(firstLines(h)).toEqual([1, 2]);

    await h.wheel('down', h.cellOf('step 03'));
    expect(firstLines(h)).toEqual([1, 2 + WHEEL_LINES]);

    await h.wheel('down', { x: 5, y: 8 });
    expect(firstLines(h)).toEqual([1, 2 + WHEEL_LINES]);
  });
});

/** Outer box of the bordered pane that shows `text`, from the corners and edges around it. */
function paneBoxOf(h: TuiHarness, text: string): { left: number; right: number; top: number; bottom: number } {
  const rows = h.frame().split('\n');
  const { x, y } = h.cellOf(text);
  const left = rows[y]?.lastIndexOf('│', x) ?? -1;
  const right = rows[y]?.indexOf('│', x) ?? -1;
  const top = rows.findLastIndex((line, index) => index < y && line[left] === '╭');
  const bottom = rows.findIndex((line, index) => index > y && line[left] === '╰');

  return { left, right, top, bottom };
}

/** The last turn in Chat; the Log shows it as JSON. */
const LAST_TURN = '  turn 60';
const CHAT_AND_LOG = treeOf(['Work', row(pane('chat'), pane('log'))]);

describe('a tab with several panes', () => {
  it.each([
    { columns: 80, rows: 24 },
    { columns: 120, rows: 40 },
    { columns: 200, rows: 60 },
  ])('draws Chat beside Log at $columns x $rows', async ({ columns, rows }) => {
    const h = await started(CHAT_AND_LOG, { size: { columns, rows } });

    await h.press(KEYS.enter);

    const chat = paneBoxOf(h, LAST_TURN);
    const log = paneBoxOf(h, 'lines 1-');
    expect(chat).toMatchObject({ left: 0, right: columns / 2 - 1, bottom: rows - 3 });
    expect(log).toEqual({ ...chat, left: columns / 2, right: columns - 1 });
  });

  it('stacks a row too narrow for both', async () => {
    const h = await started(CHAT_AND_LOG, { size: { columns: 56, rows: 30 } });

    await h.press(KEYS.enter);

    const chat = paneBoxOf(h, LAST_TURN);
    const log = paneBoxOf(h, 'lines 1-');
    expect(chat).toMatchObject({ left: 0, right: 55 });
    expect(log).toEqual({ left: 0, right: 55, top: chat.bottom + 1, bottom: 27 });
  });

  it.each([
    { tree: 'cards beside Chat', node: row(THREE_CARDS[1], pane('chat')), titles: ['Decisions', 'Now', 'Links'] },
    { tree: 'a card over Chat', node: column(pane('now'), pane('chat')), titles: ['Now'] },
  ])('pages the cards beside Chat: $tree', async ({ node, titles }) => {
    const h = await started(treeOf(['Work', node]), { size: { columns: 100, rows: 20 } });
    await h.press(KEYS.enter, KEYS.down);

    for (const title of titles) {
      expect(focusedCards(h)).toEqual([title]);
      expect(h.frame()).toContain(LAST_TURN);
      await h.press(KEYS.tab);
    }

    expect(h.footerRow()).toContain('leave input');
    await h.press(KEYS.shiftTab);
    expect(focusedCards(h)).toEqual(titles.slice(-1));
  });

  it('gives only the focused pane a cyan border', async () => {
    const h = await started(CHAT_AND_LOG, { turns: [{ tool: 'Bash ls' }, { tool: 'Edit a.ts' }, 'Done.'] });

    const focusedPanes = () => [...new Set(h.focusedCorners().map(({ x }) => (x < 50 ? 'chat' : 'log')))];

    await h.press(KEYS.enter);
    expect(focusedPanes()).toEqual([]);

    await h.press(KEYS.down);
    expect(focusedPanes()).toEqual(['chat']);
    expect(h.footerRow()).toContain('shift+tab pane');
    expect(h.frame()).toContain('ran 2 tools');

    await h.press(KEYS.tab);
    expect(focusedPanes()).toEqual(['chat']);
    expect(h.frame()).not.toContain('ran 2 tools');

    await h.press(KEYS.shiftTab);
    expect(focusedPanes()).toEqual(['log']);
    expect(h.footerRow()).toContain('tab/shift+tab pane');
    expect(h.frame()).toContain('t to type a message');

    await h.press(KEYS.tab);
    expect(focusedPanes()).toEqual(['chat']);
  });

  it('clicks and scrolls the pane under the pointer', async () => {
    const turns = [...numberedLines(20, 'turn'), 'see https://example.com/x'];
    const h = await started(CHAT_AND_LOG, { turns, size: { columns: 100, rows: 18 } });
    await h.press(KEYS.enter, KEYS.down);
    expect(firstLine(h)).toBe(1);

    await h.wheel('down', { x: 70, y: 8 });
    expect(firstLine(h)).toBe(1 + WHEEL_LINES);
    expect(h.footerRow()).toContain('leave input');

    await h.click({ x: 70, y: 8 });
    expect(h.footerRow()).not.toContain('leave input');
    expect(firstLine(h)).toBe(1 + WHEEL_LINES);

    await h.click(h.cellOf('https://example.com/x'));
    expect(h.opened).toEqual(['https://example.com/x']);
    expect(h.footerRow()).toContain('leave input');
    expect(firstLine(h)).toBe(1 + WHEEL_LINES);
  });

  it('focuses Chat with t and Log with L in their tab', async () => {
    const layout = treeOf(['Work', row(pane('brief'), row(pane('chat'), pane('log')))]);
    const h = await started(layout, { size: { columns: 150, rows: 40 } });
    const columnsFocused = () => [...new Set(h.focusedCorners().map(({ x }) => Math.floor((4 * x) / 150)))];
    const onScreen = () => ['THE BRIEF', LAST_TURN, 'Log: plan'].filter(text => h.frame().includes(text)).length;
    await h.press(KEYS.enter, KEYS.down);
    expect(columnsFocused()).toEqual([0]);

    await h.press('t');
    expect(columnsFocused()).toEqual([2]);
    expect(h.footerRow()).toContain('leave input');
    expect(onScreen()).toBe(3);

    await h.press(KEYS.esc, 'L');
    expect(columnsFocused()).toEqual([3]);
    expect(h.activeTab()).toBe('Work');
    expect(onScreen()).toBe(3);
  });
});

describe('a tab with several panes whose tree changes', () => {
  const SIZE = { columns: 130, rows: 30 };
  const FILES_OVER_LOG = treeOf(['Work', row(pane('chat'), column(pane('files'), pane('log')))]);
  const LOG_OVER_FILES = treeOf(['Work', row(column(pane('log'), pane('files')), pane('chat'))]);
  const NO_LOG = treeOf(['Work', row(pane('files'), pane('chat'))]);

  it('keeps each scroll and draft while focus and tree change', async () => {
    const h = TuiHarness.create([taskView('T-001', { status: 'running', runs: [PLAN_RUN] })], {
      layout: FILES_OVER_LOG,
      size: SIZE,
    });

    onTestFinished(() => {
      h.dispose();
    });

    h.app.changeSet.mockResolvedValue(sampleChangeSet([changedFile('a.ts')]));
    h.writeRunLog('T-001', PLAN_RUN, numberedLines(60, 'turn'));
    await h.start();
    /** Files also says which lines it shows. */
    const logLine = () => /lines (\d+)-\d+ of 16/.exec(h.frame())?.[1];
    const firstTurn = () => / {2}turn (\d+)/.exec(h.frame())?.[1];
    await h.press(KEYS.enter, KEYS.down, KEYS.up, KEYS.up);
    await h.type('half a thought');
    const turn = firstTurn();

    const expectKept = () => {
      expect(firstTurn()).toBe(turn);
      expect(h.frame()).toContain('half a thought');
    };

    await h.press(KEYS.shiftTab, 'j', 'j', KEYS.shiftTab);
    expect(h.footerRow()).toContain('read diff');
    await h.press('m');
    await h.type('why this line');
    await h.press(KEYS.esc, KEYS.tab);
    expect(logLine()).toBe('3');
    expectKept();

    await h.setLayout(LOG_OVER_FILES);
    expect(logLine()).toBe('3');
    expectKept();

    await h.setLayout(NO_LOG);
    expect(h.tabCue()).toBe('tabs');
    expectKept();

    await h.setLayout(LOG_OVER_FILES);
    expect(h.tabCue()).toBe('panel');
    expect(logLine()).toBe('3');
    expectKept();

    await h.press(KEYS.tab, 'm');
    expect(h.frame()).toContain('why this line');
    expectKept();
  });
});
