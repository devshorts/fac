import { describe, expect, it, onTestFinished } from 'vitest';

import type { GateQuestions } from '../tasks/gate-questions.js';

import { taskView } from '../testing/fake-factory-app.js';
import { FORMATS_QUESTION, GateFixture, STORE_QUESTION } from '../testing/gate-fixture.js';
import { atGate, BELOW, configWithStage, GateScreen, SHORT, WIDE } from '../testing/gate-screen.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const ABOVE = /\^ \d+ more above/;
const LIST_FOOTER = 'enter open';
const GATE_FOOTER = 'enter pick  a submit  esc back to list  ? help';
const TYPING_FOOTER = 'enter/esc done';
const POLL_MS = 20;

describe('gate questions on the dashboard', () => {
  it('shows every question without opening the task', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    const rows = screen.detailRows();

    expect(rows).toContain('Pick the session store and the export formats.');
    expect(rows.indexOf(`1. ${STORE_QUESTION}`)).toBeGreaterThan(0);
    expect(rows.indexOf(`2. ${FORMATS_QUESTION}`)).toBeGreaterThan(rows.indexOf(`1. ${STORE_QUESTION}`));

    expect(rows).toEqual(
      expect.arrayContaining([
        '   pick one, not answered',
        '   pick any, not answered',
        '       Already runs in staging.',
        '   ( ) Postgres',
        '       One store for everything.',
        '       Opens in spreadsheets.',
        '   [ ] JSON',
        '       Keeps nested fields.',
      ])
    );

    expect(rows.filter(row => row.endsWith('Other: your own answer'))).toHaveLength(2);

    expect(rows.filter(row => row.includes('(Recommended)'))).toEqual([
      '   ( ) Redis (Recommended)',
      '   [ ] CSV (Recommended)',
    ]);
  });

  it('shows the question count on the row and links an https preview', async () => {
    const { h } = await GateScreen.open(GateFixture.fourByFour('plan'), { size: { columns: 120, rows: 130 } });

    expect(h.frame()).toContain('4 questions');
    expect(h.rawFrame()).toContain('\u001B]8;;https://example.com/boards/choice-3-1');
  });

  it('shows no sign when everything fits', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));

    expect(screen.h.frame()).not.toMatch(BELOW);
    expect(screen.h.frame()).not.toMatch(ABOVE);
  });
});

describe('scrolling the gate questions', () => {
  it.each([SHORT, WIDE])('brings every line into view with the wheel at $columns x $rows', async size => {
    const gate = GateFixture.fourByFour('plan');
    const screen = await GateScreen.open(gate, { size });

    const frames = await screen.framesToTheEnd(() => screen.wheelOverDetail('down'));

    const seen = new Set(frames.flat());
    expect(screen.panelTexts(gate).filter(text => !seen.has(text))).toEqual([]);
    expect(frames[0]?.at(-1)).toMatch(/^v \d+ more below$/);
    expect(frames.at(-1)?.at(-1)).toMatch(/^\^ \d+ more above$/);
    expect(frames.length).toBeGreaterThan(1);
  });

  it.each([SHORT, WIDE])('brings every line into view with the keys at $columns x $rows', async size => {
    const gate = GateFixture.fourByFour('plan');
    const screen = await GateScreen.open(gate, { size });
    await screen.h.press(KEYS.right);

    const frames = await screen.framesToTheEnd(() => screen.h.press(KEYS.down));

    const seen = new Set(frames.flat().map(row => row.replace(/^ > (?=[([])/, '   ')));
    expect(screen.panelTexts(gate).filter(text => !seen.has(text))).toEqual([]);
    expect(frames[0]?.at(-1)).toMatch(/^v \d+ more below$/);
    expect(frames.at(-1)?.at(-1)).toMatch(/^\^ \d+ more above$/);
  });

  it('starts another task at its top', async () => {
    const gate = GateFixture.fourByFour('plan');
    const screen = await GateScreen.open(gate, { others: [taskView('T-002', { status: 'paused' })], size: SHORT });
    await screen.wheelOverDetail('down');
    expect(screen.h.frame()).toMatch(ABOVE);

    await screen.h.press('j', 'k');

    expect(screen.detailRows()[0]).toContain('Waiting at the plan gate');
  });

  it('shows the prompt below long questions when m is pressed', async () => {
    const screen = await GateScreen.open(GateFixture.fourByFour('plan'), { size: SHORT });

    await screen.h.press('m');
    await screen.h.type('pick');
    expect(screen.detailRows()).toContain('> pick');

    for (let turn = 0; turn < 30; turn += 1) {
      await screen.wheelOverDetail('up');
    }
    expect(screen.detailRows()).toContain('1. Which choice fits question 1?');
    expect(screen.detailRows()).not.toContain('> pick');

    await screen.h.press('y');
    expect(screen.detailRows()).toContain('> picky');
  });
});

describe('the keys of the gate questions', () => {
  it('keeps the keys in the list while the terminal is too short for the panel', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    const { h } = screen;
    await h.press(KEYS.right);
    expect(h.footerRow().trim()).toBe(GATE_FOOTER);

    await h.resize({ columns: 120, rows: 23 });
    expect(h.footerRow()).toContain(LIST_FOOTER);

    await h.press(KEYS.right);
    expect(h.statusRow()).toContain('Make the terminal at least 24 rows tall to show the detail pane.');
    expect(h.footerRow()).toContain(LIST_FOOTER);
  });

  it('right focuses the panel and esc returns', async () => {
    const gate = GateFixture.validGate('plan');
    const screen = await GateScreen.open(gate, { others: [taskView('T-002', { status: 'paused' })] });
    const { h } = screen;
    expect(screen.detailRows()[0]).toBe('Waiting at the plan gate  0 of 2 answered');
    expect(screen.detailFocused()).toBe(false);

    await h.press(KEYS.right);
    expect(screen.detailFocused()).toBe(true);
    expect(h.footerRow().trim()).toBe(GATE_FOOTER);
    expect(screen.detailRows()).toContain('> reply to the gate and move the task on');
    expect(screen.highlighted()).toBe('Redis (Recommended)');

    await h.press(KEYS.down);
    expect(h.selectedTaskId()).toBe('T-001');
    expect(screen.highlighted()).toBe('Postgres');

    await h.press(KEYS.esc);
    expect(h.footerRow()).toContain(LIST_FOOTER);
    expect(screen.highlighted()).toBeUndefined();

    await h.press(KEYS.down);
    expect(h.selectedTaskId()).toBe('T-002');
  });

  it('keeps the highlight while the list has the keys', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));

    await screen.h.press('l', 'j', 'j', 'j', 'h', KEYS.tab);

    expect(screen.highlighted()).toBe('CSV (Recommended)');
  });

  it('keeps the highlighted option in view', async () => {
    const screen = await GateScreen.open(GateFixture.fourByFour('plan'), { size: SHORT });

    const labels = [1, 2, 3, 4].flatMap(question => [
      `Choice ${question}.1 (Recommended)`,
      ...[2, 3, 4].map(option => `Choice ${question}.${option}`),
      'Other: your own answer',
    ]);

    await screen.h.press(KEYS.right);
    const seen = [screen.highlighted()];

    for (let presses = 1; presses < labels.length; presses += 1) {
      await screen.h.press(KEYS.down);
      seen.push(screen.highlighted());
    }

    expect(seen).toEqual(labels);
  });

  it('brings the highlighted option back after the wheel moves it out of view', async () => {
    const screen = await GateScreen.open(GateFixture.fourByFour('plan'), { size: SHORT });
    await screen.h.press(KEYS.right);
    await screen.framesToTheEnd(() => screen.wheelOverDetail('down'));
    expect(screen.highlighted()).toBeUndefined();

    await screen.h.press(KEYS.down);

    expect(screen.highlighted()).toBe('Choice 1.1 (Recommended)');
  });

  it('returns to the gate when the help closes', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));

    await screen.h.press(KEYS.right, KEYS.down, '?');
    expect(screen.h.frame()).toContain('In the task list: navigation');

    await screen.h.press(KEYS.esc);
    expect(screen.h.footerRow().trim()).toBe(GATE_FOOTER);
    expect(screen.highlighted()).toBe('Postgres');
  });

  it('says when the selected task has no gate to show', async () => {
    const h = TuiHarness.create([taskView('T-001', { status: 'running' })]);

    onTestFinished(() => {
      h.dispose();
    });

    await h.start();

    await h.press(KEYS.right);

    expect(h.statusRow()).toContain('T-001 has no gate questions to show.');
    expect(h.footerRow()).toContain(LIST_FOOTER);
  });

  it('shows a gate at any stage', async () => {
    const gate = GateFixture.validGate('weigh-options');
    const screen = await GateScreen.open(gate, { config: configWithStage('weigh-options') });
    expect(screen.detailRows()[0]).toContain('Waiting at the weigh-options gate');

    await screen.h.press(KEYS.right);

    expect(screen.highlighted()).toBe('Redis (Recommended)');
  });

  it('scrolls the summary of a gate with no questions', async () => {
    const summary = Array.from({ length: 20 }, (_, index) => `Point ${index + 1}.`).join('\n');
    const gate = { ...GateFixture.validGate('plan'), summary, questions: [] };
    const screen = await GateScreen.open(gate, { size: SHORT });
    expect(screen.detailRows()).not.toContain('Point 20.');

    await screen.h.press(KEYS.right);
    const frames = await screen.framesToTheEnd(() => screen.h.press(KEYS.down));

    expect(frames.flat()).toContain('Point 20.');
  });
});

describe('gate keys that arrive in one read', () => {
  it('picks the option above Other when up and enter arrive together', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    await screen.h.press(KEYS.right, KEYS.down, KEYS.down);
    expect(screen.highlighted()).toBe('Other: your own answer');

    await screen.h.press(KEYS.up + KEYS.enter);

    expect(screen.marked()).toEqual(['Postgres']);
    expect(screen.h.footerRow().trim()).toBe(GATE_FOOTER);
  });

  it('keeps that pick when a letter follows', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    await screen.h.press(KEYS.right, KEYS.down, KEYS.down, KEYS.up + KEYS.enter);

    await screen.h.press('z');

    expect(screen.marked()).toEqual(['Postgres']);
    expect(screen.h.footerRow().trim()).toBe(GATE_FOOTER);
  });

  it('opens the own answer when down and enter arrive together', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    await screen.h.press(KEYS.right, KEYS.down);

    await screen.h.press(KEYS.down + KEYS.enter);

    expect(screen.h.footerRow().trim()).toBe(TYPING_FOOTER);
  });

  // The dashboard reaches the gate keys through the panel, the task view through its gate tab.
  it.each([
    { screen: 'the dashboard', arrow: 'up', key: KEYS.up, toOther: [KEYS.right, KEYS.down, KEYS.down] },
    { screen: 'the dashboard', arrow: 'down', key: KEYS.down, toOther: [KEYS.right, KEYS.down, KEYS.down] },
    { screen: 'the task view', arrow: 'up', key: KEYS.up, toOther: [KEYS.enter, KEYS.down, KEYS.down, KEYS.down] },
    { screen: 'the task view', arrow: 'down', key: KEYS.down, toOther: [KEYS.enter, KEYS.down, KEYS.down, KEYS.down] },
  ])('keeps the own answer open on $screen when enter and $arrow arrive together', async ({ key, toOther }) => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    await screen.h.press(...toOther);
    expect(screen.highlighted()).toBe('Other: your own answer');

    await screen.h.press(KEYS.enter + key);

    expect(screen.h.footerRow().trim()).toBe(TYPING_FOOTER);
    expect(screen.detailRows()).toContain(' > ( ) >  your own answer');

    await screen.h.press('z');

    expect(screen.detailRows().some(row => row.startsWith(' > (x) > z'))).toBe(true);
  });

  it('picks nothing when enter, up and enter arrive together', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    await screen.h.press(KEYS.right, KEYS.down, KEYS.down);

    await screen.h.press(KEYS.enter + KEYS.up + KEYS.enter);

    expect(screen.h.footerRow().trim()).toBe(TYPING_FOOTER);
    expect(screen.marked()).toEqual([]);
  });
});

describe('giving the keys back to the list', () => {
  it('gives the keys back and starts at the top when the questions change', async () => {
    const screen = await GateScreen.open(GateFixture.fourByFour('plan'), {
      size: SHORT,
      appProps: { pollMs: POLL_MS },
    });

    await screen.h.press(KEYS.right);
    await screen.framesToTheEnd(() => screen.h.press(KEYS.down));

    screen.h.writeTaskFile('T-001', 'gate.json', GateFixture.validGateFile('plan'));
    await screen.h.waitForReload();

    expect(screen.h.footerRow()).toContain(LIST_FOOTER);
    expect(screen.detailRows()).toContain(`1. ${STORE_QUESTION}`);
    expect(screen.h.frame()).not.toMatch(ABOVE);
  });

  it('keeps the keys when only the summary changes', async () => {
    const gate = GateFixture.validGate('plan');
    const screen = await GateScreen.open(gate, { appProps: { pollMs: POLL_MS } });
    await screen.h.press(KEYS.right, KEYS.down);

    screen.h.writeTaskFile('T-001', 'gate.json', JSON.stringify({ ...gate, summary: 'Boards are published.' }));
    await screen.h.waitFor(frame => frame.includes('Boards are published.'));

    expect(screen.h.footerRow().trim()).toBe(GATE_FOOTER);
    expect(screen.highlighted()).toBe('Postgres');
  });

  it('does not take the keys back when the same questions return', async () => {
    const gate = GateFixture.validGate('plan');
    const screen = await GateScreen.open(gate, { appProps: { pollMs: POLL_MS } });
    await screen.h.press(KEYS.right);

    screen.h.app.listTasks.mockReturnValue([taskView('T-001', { status: 'running', stage: 'plan' })]);
    await screen.h.waitFor(frame => !frame.includes('Waiting at the plan gate'));
    screen.h.app.listTasks.mockReturnValue([atGate('T-001', gate)]);
    await screen.h.waitFor(frame => frame.includes('Waiting at the plan gate'));

    expect(screen.h.footerRow()).toContain(LIST_FOOTER);
  });

  it.each([
    { name: 'another row', clicked: 'T-002' },
    { name: 'its own row', clicked: 'T-001' },
  ])('returns the keys to the list on a click on $name', async ({ clicked }) => {
    const gate = GateFixture.validGate('plan');
    const screen = await GateScreen.open(gate, { others: [taskView('T-002', { status: 'paused' })] });
    await screen.h.press(KEYS.right);

    await screen.h.click(screen.h.cellOf(clicked));

    expect(screen.h.selectedTaskId()).toBe(clicked);
    expect(screen.h.footerRow()).toContain(LIST_FOOTER);
  });
});

describe('the footer of a task that waits at a gate', () => {
  it.each([SHORT, WIDE])('shows the four keys of the list at $columns x $rows', async size => {
    const { h } = await GateScreen.open(GateFixture.fourByFour('plan'), { size });

    expect(h.footerRow().trim()).toBe('enter open  m message  a approve  ? help');
  });

  it('names how to approve a gate with no questions', async () => {
    const { h } = await GateScreen.open({ ...GateFixture.validGate('plan'), questions: [] }, { size: SHORT });
    expect(h.frame()).not.toContain('answered');

    await h.press(KEYS.right);

    expect(h.footerRow().trim()).toBe('a approve  esc back to list  ? help');
  });
});

describe('picking', () => {
  it('picks with enter and space at any stage', async () => {
    const gate = GateFixture.validGate('weigh-options');
    const screen = await GateScreen.open(gate, { config: configWithStage('weigh-options') });

    await screen.h.press(KEYS.right, KEYS.enter);
    expect(screen.marked()).toEqual(['Redis (Recommended)']);
    expect(screen.detailRows()[0]).toBe('Waiting at the weigh-options gate  1 of 2 answered');

    await screen.h.press(KEYS.down, ' ');
    expect(screen.marked()).toEqual(['Postgres']);
    expect(screen.highlighted()).toBe('Postgres');

    await screen.h.press(KEYS.down, KEYS.down, ' ', KEYS.down, KEYS.enter);
    expect(screen.marked()).toEqual(['Postgres', 'CSV (Recommended)', 'JSON']);

    await screen.h.press(' ');
    expect(screen.marked()).toEqual(['Postgres', 'CSV (Recommended)']);
    expect(screen.detailRows()).toContain('   pick any, answered');
  });

  it('reveals before it picks', async () => {
    const screen = await GateScreen.open(GateFixture.fourByFour('plan'), { size: SHORT });
    await screen.h.press(KEYS.right);
    await screen.framesToTheEnd(() => screen.wheelOverDetail('down'));
    expect(screen.highlighted()).toBeUndefined();

    await screen.h.press(KEYS.enter);
    expect(screen.highlighted()).toBe('Choice 1.1 (Recommended)');
    expect(screen.marked()).toEqual([]);

    await screen.h.press(KEYS.enter);
    expect(screen.marked()).toEqual(['Choice 1.1 (Recommended)']);
  });

  it('picks nothing in a gate with no questions', async () => {
    const screen = await GateScreen.open({ ...GateFixture.validGate('plan'), questions: [] });

    await screen.h.press(KEYS.right, KEYS.enter, ' ');

    expect(screen.h.footerRow()).toContain('esc back to list');
    expect(screen.h.selectedTaskId()).toBe('T-001');
  });
});

describe('typing an own answer', () => {
  it.each([
    { name: 'enter', key: KEYS.enter },
    { name: 'esc', key: KEYS.esc },
  ])('takes every letter as text until $name', async ({ key }) => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    const { h } = screen;
    await h.press(KEYS.right, KEYS.down, KEYS.down, KEYS.enter);
    expect(h.footerRow().trim()).toBe(TYPING_FOOTER);
    expect(screen.detailFocused()).toBe(true);

    await h.press('a', 'q', 'j', '?', ' ', 'k');
    expect(screen.detailRows().some(row => row.startsWith(' > (x) > aqj? k'))).toBe(true);
    expect(h.footerRow().trim()).toBe(TYPING_FOOTER);

    await h.press(key);
    expect(h.footerRow().trim()).toBe(GATE_FOOTER);
    expect(screen.highlighted()).toBe('Other: aqj? k');
    expect(screen.marked()).toEqual(['Other: aqj? k']);

    await h.press(KEYS.down);
    expect(screen.highlighted()).toBe('CSV (Recommended)');
  });

  it('keeps every letter of one burst', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));
    await screen.h.press(KEYS.right, KEYS.down, KEYS.down, KEYS.enter);

    await screen.h.pressRapidly('S', 'Q', 'L', 'i', 't', 'e');

    expect(screen.detailRows().some(row => row.startsWith(' > (x) > SQLite'))).toBe(true);
  });

  it('scrolls the input into view', async () => {
    const screen = await GateScreen.open(GateFixture.fourByFour('plan'), { size: SHORT });
    await screen.h.press(KEYS.right, ...Array.from({ length: 12 }, () => KEYS.down));

    for (let moves = 0; moves < 20 && screen.highlighted() !== 'Other: your own answer'; moves += 1) {
      await screen.h.press(KEYS.down);
    }
    await screen.h.press(KEYS.enter);

    for (let turn = 0; turn < 10; turn += 1) {
      await screen.wheelOverDetail('down');
    }
    expect(screen.detailRows().some(row => row.startsWith(' > '))).toBe(false);

    await screen.h.press('z');

    expect(screen.detailRows().some(row => row.startsWith(' > (x) > z'))).toBe(true);
  });

  it('ends with the keys in the list when another task is clicked, and keeps the text', async () => {
    const gate = GateFixture.validGate('plan');
    const screen = await GateScreen.open(gate, { others: [taskView('T-002', { status: 'paused' })] });
    await screen.h.press(KEYS.right, KEYS.down, KEYS.down, KEYS.enter, 'z');

    await screen.h.click(screen.h.cellOf('T-002'));
    expect(screen.h.footerRow()).toContain(LIST_FOOTER);

    await screen.h.click(screen.h.cellOf('T-001'));
    expect(screen.marked()).toEqual(['Other: z']);
  });
});

const PICKS_AND_TEXT = ['Postgres', 'Other: XML'];

/** validGate with Postgres picked and XML typed as the second question's own answer; the list has the keys. */
async function answeredScreen(options: Parameters<typeof GateScreen.open>[1] = {}): Promise<GateScreen> {
  const screen = await GateScreen.open(GateFixture.validGate('plan'), { appProps: { pollMs: POLL_MS }, ...options });
  await screen.h.press(KEYS.right, KEYS.down, ' ', KEYS.down, KEYS.down, KEYS.down, KEYS.down, KEYS.enter);
  await screen.h.press('X', 'M', 'L', KEYS.enter, KEYS.esc);
  expect(screen.marked()).toEqual(PICKS_AND_TEXT);

  return screen;
}

describe('keeping picks and text', () => {
  const others = [taskView('T-002', { status: 'paused' })];

  it.each<{ name: string; visit: (screen: GateScreen) => Promise<void> }>([
    { name: 'another task was selected', visit: ({ h }) => h.press('j', 'k') },
    { name: 'the task was opened and closed', visit: ({ h }) => h.press(KEYS.enter, KEYS.esc) },
    { name: 'the help was opened and closed', visit: ({ h }) => h.press('?', KEYS.esc) },
    {
      name: 'the summary changed',
      visit: async ({ h }) => {
        const gate: GateQuestions = { ...GateFixture.validGate('plan'), summary: 'Boards are published.' };
        h.writeTaskFile('T-001', 'gate.json', JSON.stringify(gate));
        await h.waitFor(frame => frame.includes('Boards are published.'));
      },
    },
    {
      name: 'the boards were published',
      visit: async ({ h }) => {
        const artifact = { boards: ['overview'], published: 'https://example.com/canvas' };
        h.writeTaskFile('T-001', 'gate.json', JSON.stringify({ ...GateFixture.validGate('plan'), artifact }));
        await h.waitForReload();
      },
    },
    {
      name: 'gate.json could not be read for a moment',
      visit: async ({ h }) => {
        h.writeTaskFile('T-001', 'gate.json', '{');
        await h.waitFor(frame => !frame.includes(STORE_QUESTION));
        h.writeTaskFile('T-001', 'gate.json', GateFixture.validGateFile('plan'));
        await h.waitFor(frame => frame.includes(STORE_QUESTION));
      },
    },
  ])('keeps picks and text after $name', async ({ visit }) => {
    const screen = await answeredScreen({ others });

    await visit(screen);

    expect(screen.h.selectedTaskId()).toBe('T-001');
    expect(screen.marked()).toEqual(PICKS_AND_TEXT);
  });
});

describe('forgetting picks and text', () => {
  const gate = GateFixture.validGate('plan');
  const paused = taskView('T-002', { status: 'paused' });

  it('forgets them when the questions change, even when the old ones return', async () => {
    const screen = await answeredScreen();

    screen.h.writeTaskFile('T-001', 'gate.json', JSON.stringify(GateFixture.fourByFour('plan')));
    await screen.h.waitFor(frame => frame.includes('0 of 4 answered'));
    screen.h.writeTaskFile('T-001', 'gate.json', JSON.stringify(gate));
    await screen.h.waitFor(frame => frame.includes('of 2 answered'));

    expect(screen.marked()).toEqual([]);
    expect(screen.h.frame()).not.toContain('XML');
  });

  it('forgets them when the stage changes', async () => {
    const screen = await answeredScreen();

    const later = GateFixture.validGate('design');
    screen.h.writeTaskFile('T-001', 'gate.json', JSON.stringify(later));
    screen.h.app.replaceView(atGate('T-001', later));
    await screen.h.waitFor(frame => frame.includes('Waiting at the design gate'));

    expect(screen.marked()).toEqual([]);
    expect(screen.h.frame()).not.toContain('XML');
  });

  it.each([
    { name: 'while selected', away: [] as string[], back: [] as string[] },
    { name: 'while another task is selected', away: ['j'], back: ['k'] },
  ])('forgets them when the task leaves the gate $name and returns', async ({ away, back }) => {
    const screen = await answeredScreen({ others: [paused] });
    const { h } = screen;

    await h.press(...away);
    h.app.replaceView(taskView('T-001', { status: 'running', stage: 'plan' }));
    await h.waitForReload();
    h.app.replaceView(atGate('T-001', gate));
    await h.waitForReload();
    await h.press(...back);
    await h.waitFor(frame => frame.includes('of 2 answered'));

    expect(h.frame()).toContain('0 of 2 answered');
    expect(screen.marked()).toEqual([]);
  });
});
