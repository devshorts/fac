import { describe, expect, it } from 'vitest';

import type { GateQuestions } from '../tasks/gate-questions.js';

import { taskView } from '../testing/fake-factory-app.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { atGate, BELOW, configWithStage, GateScreen, SHORT, WIDE } from '../testing/gate-screen.js';
import { column, pane } from '../testing/layout-trees.js';
import { KEYS } from '../testing/tui-harness.js';
import { DEFAULT_LAYOUT } from './layout/default-layout.js';
import { GATE_TAB_LABEL } from './task-view/task-view-state.js';

const POLL_MS = 20;
const GATE = GateFixture.validGate('plan');
const ASKS_NOTHING: GateQuestions = { ...GATE, questions: [] };
const RUNNING = taskView('T-001', { status: 'running', stage: 'plan' });

const TAB_BAR_FOOTER = /^down answer questions {2}left\/right tab {2}esc back {2}a approve {2}t talk/;
const PANEL_FOOTER = 'up/down move  enter pick  a submit  m reply  esc back to tabs  ? help';
const TYPING_FOOTER = 'enter/esc done';
const PROMPT_FOOTER = 'enter reply  esc leave prompt';

type OpenOptions = Parameters<typeof GateScreen.open>[1];

/** T-001 open in the task view, with the keys in the tab bar. */
async function openedTask(gate: GateQuestions = GATE, options: OpenOptions = {}): Promise<GateScreen> {
  const screen = await GateScreen.open(gate, options);
  await screen.h.press(KEYS.enter);

  return screen;
}

describe('opening a task that waits at a gate', () => {
  it('lands on the gate tab, before the tabs of the layout', async () => {
    const { h } = await openedTask();

    expect(h.activeTab()).toBe(GATE_TAB_LABEL);
    expect(h.tabCue()).toBe('tabs');
    expect(h.frame()).toMatch(/^ Input {3}Overview {3}Chat /m);
  });

  it.each([SHORT, WIDE])('brings every question into view with the keys at $columns x $rows', async size => {
    const gate = GateFixture.fourByFour('plan');
    const screen = await openedTask(gate, { size });
    await screen.h.press(KEYS.down);
    expect(screen.h.footerRow()).toContain('a submit');
    expect(screen.h.footerRow()).toContain('m reply');

    const frames = await screen.framesToTheEnd(() => screen.h.press(KEYS.down));

    const seen = new Set(frames.flat().map(row => row.replace(/^ > (?=[([])/, '   ')));
    expect(screen.panelTexts(gate).filter(text => !seen.has(text))).toEqual([]);
    expect([...seen]).toContain('> m: reply to the gate');
  });

  it.each([SHORT, WIDE])('brings every question into view with the wheel at $columns x $rows', async size => {
    const gate = GateFixture.fourByFour('plan');
    const screen = await openedTask(gate, { size });

    const frames = await screen.framesToTheEnd(() => screen.wheelOverDetail('down'));

    const seen = new Set(frames.flat());
    expect(screen.panelTexts(gate).filter(text => !seen.has(text))).toEqual([]);
    expect([...seen]).toContain('> reply to the gate');
    expect(screen.h.tabCue()).toBe('tabs');
  });

  it('works at a stage and persona fac does not ship', async () => {
    const gate = GateFixture.validGate('weigh-options');
    const screen = await openedTask(gate, { config: configWithStage('weigh-options', 'arbiter') });
    expect(screen.h.activeTab()).toBe(GATE_TAB_LABEL);
    expect(screen.detailRows()[0]).toBe('Waiting at the weigh-options gate  0 of 2 answered');

    await screen.h.press(KEYS.down, KEYS.enter, 'a', 'y');

    expect(screen.h.app.answer.mock.calls).toEqual([['T-001', { answers: { store: 'Redis (Recommended)' } }, 'tui']]);
  });

  it('opens the board of the highlighted option', async () => {
    const screen = await openedTask(GateFixture.boardsGate('plan'));

    await screen.h.press(KEYS.down, KEYS.down);
    expect(screen.h.footerRow()).toContain('w boards');
    await screen.h.press('w');

    expect(screen.h.opened).toHaveLength(1);
    expect(screen.h.opened[0]).toContain('/T-001/design/direction-airy.dc.html');
  });
});

describe('opening a task without an open gate', () => {
  it.each<{ name: string; prepare: (screen: GateScreen) => void }>([
    {
      name: 'the task runs',
      prepare: ({ h }) => {
        h.app.replaceView(RUNNING);
      },
    },
    {
      name: 'gate.json is invalid',
      prepare: ({ h }) => {
        h.writeTaskFile('T-001', 'gate.json', '{');
      },
    },
    {
      name: 'gate.json is empty',
      prepare: ({ h }) => {
        h.writeTaskFile('T-001', 'gate.json', '');
      },
    },
  ])('shows no gate tab when $name', async ({ prepare }) => {
    const screen = await GateScreen.open(GATE, { appProps: { pollMs: POLL_MS } });
    prepare(screen);
    await screen.h.waitForReload();

    await screen.h.press(KEYS.enter);

    expect(screen.h.activeTab()).toBe('Overview');
    expect(screen.h.frame()).toMatch(/^ Overview {3}Chat /m);
  });
});

describe('one state on the dashboard and in the gate tab', () => {
  it('shares picks, own text and the reply draft both ways', async () => {
    const screen = await GateScreen.open(GATE);
    const { h } = screen;
    await h.press(KEYS.right, KEYS.down, ' ', KEYS.down, KEYS.down, KEYS.down, KEYS.down, KEYS.enter);
    await h.press('X', 'M', 'L', KEYS.enter, KEYS.esc, 'm');
    await h.type('why');
    await h.press(KEYS.esc);

    await h.press(KEYS.enter);
    expect(h.activeTab()).toBe(GATE_TAB_LABEL);
    expect(screen.marked()).toEqual(['Postgres', 'Other: XML']);
    expect(screen.detailRows()).toContain('> why');

    await h.press(KEYS.down);
    expect(screen.highlighted()).toBe('Other: XML');
    await h.press(KEYS.up, ' ', 'm');
    await h.type(' now');
    await h.press(KEYS.esc, KEYS.esc, KEYS.esc);

    expect(h.activeTab()).toBeUndefined();
    expect(screen.marked()).toEqual(['Postgres', 'JSON', 'Other: XML']);
    expect(screen.detailRows()).toContain('> why now');
  });

  it('sends the same answer from both screens', async () => {
    const answers = [KEYS.enter, KEYS.down, KEYS.down, KEYS.down, KEYS.down, KEYS.enter, 'a'];
    const dashboard = await GateScreen.open(GATE);
    await dashboard.h.press(KEYS.right, ...answers, 'y');
    const opened = await openedTask();

    await opened.h.press(KEYS.down, ...answers);
    expect(opened.h.statusRow().trim()).toBe('Send 2 of 2 answers for T-001? y/n');
    expect(opened.h.footerRow().trim()).toBe('y send  n/esc cancel');
    await opened.h.press('y');

    expect(opened.h.app.answer).toHaveBeenCalledOnce();
    expect(opened.h.app.answer.mock.calls).toEqual(dashboard.h.app.answer.mock.calls);
    expect(opened.h.activeTab()).toBe(GATE_TAB_LABEL);
    expect(opened.h.tabCue()).toBe('tabs');
    expect(opened.marked()).toEqual([]);
  });

  it('keeps the picks and the keys when nothing is sent', async () => {
    const screen = await openedTask();

    await screen.h.press(KEYS.down, KEYS.enter, 'a', 'n');

    expect(screen.h.app.answer).not.toHaveBeenCalled();
    expect(screen.marked()).toEqual(['Redis (Recommended)']);
    expect(screen.h.footerRow().trim()).toBe(PANEL_FOOTER);
  });

  it('sends a reply from the prompt', async () => {
    const screen = await openedTask();
    await screen.h.press(KEYS.down, 'm');
    await screen.h.type('Use SQLite');

    await screen.h.press(KEYS.enter);

    expect(screen.h.app.reply.mock.calls).toEqual([['T-001', 'Use SQLite', 'tui']]);
    expect(screen.h.statusRow().trim()).toBe('Replied to T-001.');
    expect(screen.h.footerRow().trim()).toBe(PANEL_FOOTER);
    expect(screen.detailRows()).toContain('> m: reply to the gate');
  });

  it('shows the prompt below long questions when m is pressed', async () => {
    const screen = await openedTask(GateFixture.fourByFour('plan'), { size: SHORT });

    await screen.h.press(KEYS.down, 'm');
    await screen.h.type('pick');
    expect(screen.detailRows()).toContain('> pick');

    await screen.h.press(KEYS.esc);
    expect(screen.highlighted()).toBe('Choice 1.1 (Recommended)');
  });
});

describe('the gate closing while its tab shows', () => {
  const focuses: { name: string; keys: string[] }[] = [
    { name: 'the tab bar', keys: [] },
    { name: 'the options', keys: [KEYS.down] },
    { name: 'an own answer', keys: [KEYS.down, KEYS.down, KEYS.down, KEYS.enter, 'z'] },
    { name: 'the prompt', keys: [KEYS.down, 'm', 'z'] },
  ];

  it.each(focuses)('moves from $name to Overview and stays there when a gate returns', async ({ keys }) => {
    const { h } = await openedTask(GATE, { appProps: { pollMs: POLL_MS } });
    await h.press(...keys);

    h.app.replaceView(RUNNING);
    await h.waitForReload();
    expect(h.activeTab()).toBe('Overview');
    expect(h.tabCue()).toBe('tabs');
    expect(h.frame()).not.toContain(` ${GATE_TAB_LABEL} `);
    expect(h.statusRow().trim()).toBe('');

    h.app.replaceView(atGate('T-001', GATE));
    await h.waitForReload();
    expect(h.frame()).toContain(` ${GATE_TAB_LABEL} `);
    expect(h.activeTab()).toBe('Overview');
  });

  it('moves to the first tab when that is Files', async () => {
    const taskViewTree = {
      type: 'tabs' as const,
      children: [
        { label: 'Diff', node: pane('files') },
        { label: 'Chat', node: pane('chat') },
        { label: 'Cards', node: column(pane('now'), pane('links')) },
      ],
    };

    const { h } = await openedTask(GATE, {
      appProps: { pollMs: POLL_MS },
      layout: { ...DEFAULT_LAYOUT, taskView: taskViewTree },
    });

    expect(h.activeTab()).toBe(GATE_TAB_LABEL);

    h.app.replaceView(RUNNING);
    await h.waitForReload();
    await h.waitForReload();

    expect(h.activeTab()).toBe('Diff');
    expect(h.tabCue()).toBe('tabs');
    expect(h.statusRow().trim()).toBe('');
  });

  it('returns with its picks after gate.json could not be read for a moment', async () => {
    const screen = await openedTask(GATE, { appProps: { pollMs: POLL_MS } });
    const { h } = screen;
    await h.press(KEYS.down, KEYS.enter);

    h.writeTaskFile('T-001', 'gate.json', '{');
    await h.waitFor(() => h.activeTab() === 'Overview');
    h.writeTaskFile('T-001', 'gate.json', JSON.stringify(GATE));
    await h.waitFor(() => h.activeTab() === GATE_TAB_LABEL);

    expect(screen.marked()).toEqual(['Redis (Recommended)']);
  });
});

describe('the keys of the gate tab', () => {
  it('names them in the footer', async () => {
    const { h } = await openedTask();
    expect(h.footerRow()).toMatch(TAB_BAR_FOOTER);

    await h.press(KEYS.down);
    expect(h.footerRow().trim()).toBe(PANEL_FOOTER);

    await h.press('m');
    expect(h.footerRow().trim()).toBe(PROMPT_FOOTER);

    await h.press(KEYS.esc, KEYS.down, KEYS.down, KEYS.enter);
    expect(h.footerRow().trim()).toBe(TYPING_FOOTER);

    await h.press(KEYS.esc, KEYS.left);
    expect(h.footerRow()).toMatch(TAB_BAR_FOOTER);
  });

  it('names them for a gate with no questions', async () => {
    const { h } = await openedTask(ASKS_NOTHING);
    expect(h.footerRow()).toMatch(/^down open the gate {2}/);

    await h.press(KEYS.down);
    expect(h.footerRow().trim()).toBe('up/down move  a approve  m reply  esc back to tabs  ? help');

    await h.press('a');
    expect(h.footerRow().trim()).toBe('y confirm  n/esc cancel');
    await h.press('y');
    expect(h.app.approve.mock.calls).toEqual([['T-001', 'tui']]);
  });

  it('lists them in the help', async () => {
    const { h } = await openedTask(GATE, { size: { columns: 120, rows: 220 } });

    await h.press(KEYS.down, '?');

    expect(h.frame()).toContain(`Gate questions: task list and ${GATE_TAB_LABEL} tab`);
    expect(h.frame()).toMatch(/│ m +In the Input tab: /);

    await h.press(KEYS.esc);
    expect(h.footerRow().trim()).toBe(PANEL_FOOTER);
  });

  it('keeps another tab while the gate waits', async () => {
    const { h } = await openedTask(GATE, { appProps: { pollMs: POLL_MS } });

    await h.press('l');
    await h.waitForReload();

    expect(h.activeTab()).toBe('Overview');
    expect(h.footerRow()).not.toContain('answer questions');
  });

  it('stops typing when another tab is clicked, and keeps the text', async () => {
    const screen = await openedTask();
    const { h } = screen;
    await h.press(KEYS.down, KEYS.down, KEYS.down, KEYS.enter, 'z');
    expect(h.footerRow().trim()).toBe(TYPING_FOOTER);

    await h.click(h.cellOf(' Chat '));
    expect(h.activeTab()).toBe('Chat');
    await h.press('h', 'h', KEYS.down);

    expect(h.activeTab()).toBe(GATE_TAB_LABEL);
    expect(h.footerRow().trim()).toBe(PANEL_FOOTER);
    expect(screen.marked()).toEqual(['Other: z']);
  });

  it('gives the panel the keys on a click, and draws its border in the colour of the pane with the keys', async () => {
    const screen = await openedTask();
    expect(screen.detailFocused()).toBe(false);

    await screen.h.click(screen.h.cellOf('Postgres'));

    expect(screen.detailFocused()).toBe(true);
    expect(screen.h.footerRow().trim()).toBe(PANEL_FOOTER);
    expect(screen.h.frame()).not.toMatch(BELOW);
  });
});
