import { describe, expect, it, onTestFinished } from 'vitest';

import type { GateQuestions } from '../tasks/gate-questions.js';

import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { atGate, GateScreen, SHORT, WIDE } from '../testing/gate-screen.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const TALK_TEXT = 'Talking keeps the gate open; submitting or replying moves the task on';
const TALK_TEXT_START = 'Talking keeps the gate open;';
const LIST_FOOTER = 'enter open  m message  a approve  ? help';
const OPTIONS_FOOTER = 'enter pick  a submit  esc back to list  t talk  ? help';
const NO_QUESTIONS_FOOTER = 'a approve  esc back to list  t talk  ? help';
const SILENT_OPTIONS_FOOTER = 'enter pick  a submit  esc back to list  ? help';
const TALK_FOOTER = 'enter send  up/down scroll  esc leave input';
const NO_AGENT = 'T-001 has no agent to talk to; reply or approve instead.';
const IDLE_INPUT = '> m to type a message';
const LEFT_GATE = 'T-001 left the gate: press esc to use the list keys (its draft stays).';
const REPLY_HINT = '> r: reply to the gate and move the task on';
const POLL_MS = 20;
const MESSAGE_COUNT = 30;

const CAN_TALK = { driverAlive: true };

type OpenOptions = Parameters<typeof GateScreen.open>[1];

function gateOf(questionCount: number): GateQuestions {
  const gate = GateFixture.fourByFour('plan');

  return { ...gate, questions: gate.questions.slice(0, questionCount) };
}

/** The dashboard at a gate whose agent hears messages. */
function openTalk(gate = GateFixture.validGate('plan'), options: OpenOptions = {}): Promise<GateScreen> {
  return GateScreen.open(gate, { ...options, task: CAN_TALK });
}

function numberedMessages(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    type: 'message' as const,
    text: `message ${String(index + 1).padStart(2, '0')}`,
    at: '2026-01-01T11:00:00.000Z',
  }));
}

/** A short terminal with more questions and more messages than fit. */
async function openLongTalk(options: OpenOptions = {}): Promise<GateScreen> {
  const screen = await openTalk(gateOf(4), { size: SHORT, appProps: { pollMs: POLL_MS }, ...options });
  screen.h.app.inbox.set('T-001', numberedMessages(MESSAGE_COUNT));
  await screen.h.waitForReload();

  return screen;
}

/** The text rows of the stacked detail pane above and below the first row of the talk text, wherever the divider is. */
function splitPane(h: TuiHarness): { questions: string[]; talk: string[] } {
  const rows = h.frame().split('\n');
  const top = rows.findLastIndex(row => row.startsWith('╭'));
  const bottom = rows.findLastIndex(row => row.startsWith('╰'));
  const talkStart = h.cellOf(TALK_TEXT_START).y;
  expect(talkStart).toBeGreaterThan(top);

  return { questions: rows.slice(top + 1, talkStart), talk: rows.slice(talkStart, bottom) };
}

function stripped(rows: readonly string[]): string {
  return rows.map(row => row.replace(/ +/g, ' ').trim()).join('\n');
}

describe('the message input under the gate questions', () => {
  const sizes = [SHORT, WIDE];
  const counts = [0, 1, 4];

  it.each(sizes.flatMap(size => counts.map(count => ({ ...size, count }))))(
    'shows under $count questions at $columns x $rows',
    async ({ count, ...size }) => {
      const screen = await openTalk(gateOf(count), { size });
      const talk = screen.talkRows();

      expect(screen.detailRows().length).toBeGreaterThanOrEqual(2);
      expect(talk.join(' ').replace(/ +/g, ' ')).toContain(TALK_TEXT);
      expect(stripped(talk.slice(-3))).toMatch(/^╭─+╮\n/);
      expect(stripped(talk)).toContain(IDLE_INPUT);
    }
  );

  it('shows at a gate without gate.json', async () => {
    const h = TuiHarness.create([taskView('T-001', { status: 'awaiting_gate', driverAlive: true })], { size: SHORT });

    onTestFinished(() => {
      h.dispose();
    });

    await h.start();

    expect(h.frame()).toContain(TALK_TEXT_START);
    expect(h.footerRow().trim()).toBe(LIST_FOOTER);
  });

  it('fits a pane of 8 rows', async () => {
    const screen = await openLongTalk();
    const { h } = screen;

    await h.press(...Array.from({ length: 12 }, () => '>'));

    const { questions, talk } = splitPane(h);
    expect(questions.length + talk.length).toBe(8);
    expect(questions.length).toBeGreaterThanOrEqual(2);
    expect(stripped(talk)).toContain(IDLE_INPUT);
  });

  it.each([
    { columns: 76, textRows: 2 },
    { columns: 77, textRows: 1 },
  ])('says what talking does on $textRows rows at $columns columns', async ({ columns, textRows }) => {
    const { h } = await openTalk(undefined, { size: { columns, rows: 40 } });
    const { talk } = splitPane(h);

    expect(talk.findIndex(row => row.includes('╭'))).toBe(textRows);

    expect(
      stripped(talk.slice(0, textRows))
        .replace(/ ?│\n?│? ?/g, ' ')
        .trim()
    ).toBe(TALK_TEXT);
  });

  it('names the message key in the footer of the list and of the options at 80 columns', async () => {
    const { h } = await openTalk(undefined, { size: SHORT });
    expect(h.footerRow().trim()).toBe(LIST_FOOTER);

    await h.press(KEYS.right);

    expect(h.footerRow().trim()).toBe(OPTIONS_FOOTER);
  });

  it('names talk in the footer of a gate with no questions', async () => {
    const { h } = await openTalk(gateOf(0), { size: SHORT });

    await h.press(KEYS.right);

    expect(h.footerRow().trim()).toBe(NO_QUESTIONS_FOOTER);
  });
});

describe('a gate whose agent hears nothing', () => {
  it('shows no input, and m types a reply', async () => {
    const { h } = await GateScreen.open(GateFixture.validGate('plan'), { size: SHORT });
    expect(h.frame()).not.toContain(TALK_TEXT_START);
    expect(h.frame()).not.toContain(IDLE_INPUT);
    expect(h.footerRow().trim()).toBe(LIST_FOOTER);

    await h.press('m');
    await h.type('pick redis');
    await h.press(KEYS.enter);

    expect(h.app.reply).toHaveBeenCalledExactlyOnceWith('T-001', 'pick redis', 'tui');
    expect(h.app.say).not.toHaveBeenCalled();
  });

  it('keeps the keys in the options on t', async () => {
    const { h } = await GateScreen.open(GateFixture.validGate('plan'), { size: SHORT });

    await h.press(KEYS.right, 't');

    expect(h.statusRow().trim()).toBe(NO_AGENT);
    expect(h.footerRow().trim()).toBe(SILENT_OPTIONS_FOOTER);
  });
});

describe('the message keys at a gate', () => {
  it.each([
    { from: 'the list', keys: ['m'], back: LIST_FOOTER },
    { from: 'the options', keys: [KEYS.right, 't'], back: OPTIONS_FOOTER },
  ])('gives the input the keys from $from, and esc returns there with the draft kept', async ({ keys, back }) => {
    const screen = await openTalk(undefined, { size: SHORT });
    const { h } = screen;

    await h.press(...keys);
    expect(h.footerRow().trim()).toBe(TALK_FOOTER);
    expect(screen.detailFocused()).toBe(true);
    await h.type('why aq');

    await h.press(KEYS.esc);

    expect(h.footerRow().trim()).toBe(back);
    expect(stripped(screen.talkRows())).toContain('> why aq');
    expect(h.app.approve).not.toHaveBeenCalled();
  });

  it('does nothing on t in the list, where the reply hint names the key that replies', async () => {
    const { h } = await openTalk();
    expect(h.frame()).toContain(REPLY_HINT);
    const before = h.frame();

    await h.press('t');

    expect(h.frame()).toBe(before);
  });

  it('says how tall the terminal must be while the pane is hidden', async () => {
    const { h } = await openTalk(undefined, { size: { columns: 80, rows: 23 } });

    await h.press('m');

    expect(h.statusRow().trim()).toBe('Make the terminal at least 24 rows tall to show the detail pane.');
    expect(h.footerRow()).toContain('enter open');
  });

  it('keeps the Chat tab and the gate on one draft', async () => {
    const { h } = await openTalk();
    await h.press('m');
    await h.type('a shared draft');

    await h.press(KEYS.esc, KEYS.enter, 't');

    expect(h.activeTab()).toBe('Chat');
    expect(h.frame()).toContain('> a shared draft');
  });
});

describe('sending at a gate', () => {
  it('sends through say and leaves the gate and the picks as they are', async () => {
    const screen = await openTalk();
    const { h } = screen;
    await h.press(KEYS.right, KEYS.enter);
    const marked = screen.marked();
    expect(marked).toHaveLength(1);

    await h.press('t', KEYS.enter);
    expect(h.app.say).not.toHaveBeenCalled();

    await h.type('why Redis?');
    await h.press(KEYS.enter);

    expect(h.app.say.mock.calls).toEqual([['T-001', 'why Redis?']]);
    expect(stripped(screen.talkRows())).toContain('you 12:00 why Redis?');
    expect(stripped(screen.talkRows())).not.toContain('> why Redis?');
    expect(h.footerRow().trim()).toBe(TALK_FOOTER);
    expect(screen.marked()).toEqual(marked);
    expect(h.app.getTask('T-001').task.status).toBe('awaiting_gate');

    await h.press(KEYS.esc, 'a');
    expect(h.app.answer).not.toHaveBeenCalled();
    await h.press('y');

    expect(h.app.answer).toHaveBeenCalledTimes(1);
    expect(h.app.reply).not.toHaveBeenCalled();
    expect(h.app.approve).not.toHaveBeenCalled();
  });

  it('shows the new message after the conversation was scrolled up', async () => {
    const screen = await openLongTalk();
    const { h } = screen;
    await h.press('m', KEYS.up, KEYS.up, KEYS.up);
    expect(stripped(screen.talkRows())).not.toContain('message 30');

    await h.type('the newest');
    await h.press(KEYS.enter);

    expect(stripped(screen.talkRows())).toContain('you 12:00 the newest');
  });

  it('keeps the draft, the input and the gate when nothing hears the message', async () => {
    const driver = GateFixture.harness();
    onTestFinished(() => driver.dispose());
    const task = await GateFixture.awaitingTask(driver, { 'gate.json': GateFixture.validGateFile() });
    const h = TuiHarness.over(driver.app, { size: WIDE });

    onTestFinished(() => {
      h.dispose();
    });

    await h.start();
    await h.press('m');
    driver.store.save({ ...task, runs: [] });
    await h.type('anyone there?');
    await h.press(KEYS.enter);

    expect(h.statusRow()).toContain('Nothing would hear this');
    expect(h.frame()).toContain('> anyone there?');
    expect(h.footerRow().trim()).toBe(TALK_FOOTER);
    expect(driver.store.readInbox(task.id, 0).events.filter(event => event.type === 'message')).toEqual([]);

    await h.press(KEYS.esc);
    expect(h.frame()).not.toContain(TALK_TEXT_START);

    await h.press(KEYS.right, 't');
    expect(h.statusRow()).toContain(`${task.id} has no agent to talk to`);
  });
});

describe('the conversation at a gate', () => {
  it('shows the messages of the Chat tab and the sign of an agent at work', async () => {
    const run = agentRun('plan-planner-1', {
      stage: 'plan',
      persona: 'planner',
      startedAt: '2026-01-01T11:00:00.000Z',
    });

    const gate = GateFixture.validGate('plan');

    const screen = await GateScreen.open(gate, {
      task: { driverAlive: true, runs: [run] },
      appProps: { pollMs: POLL_MS },
    });

    const { h } = screen;
    expect(stripped(screen.talkRows())).toContain('... thinking');

    h.writeRunLog('T-001', run, ['Redis runs in staging.']);

    h.app.replaceView(
      atGate('T-001', gate, { driverAlive: true, runs: [{ ...run, endedAt: '2026-01-01T11:05:00.000Z' }] })
    );

    await h.waitForReload();

    expect(stripped(screen.talkRows())).toContain('Redis runs in staging.');
    expect(h.frame()).not.toContain('... thinking');

    await h.press(KEYS.enter, 't');
    expect(h.activeTab()).toBe('Chat');
    expect(h.frame()).toContain('Redis runs in staging.');
  });

  it('scrolls alone with the keys of the input', async () => {
    const screen = await openLongTalk();
    const { h } = screen;
    const questions = screen.detailRows();
    const atEnd = screen.talkRows();
    expect(stripped(atEnd)).toContain('message 30');

    await h.press('m', KEYS.up);
    expect(stripped(screen.talkRows())).not.toContain('message 30');
    expect(screen.detailRows()).toEqual(questions);

    await h.press(KEYS.down, KEYS.esc);
    expect(screen.talkRows()).toEqual(atEnd);
  });

  it('stays where it is while the options scroll', async () => {
    const screen = await openLongTalk();
    const { h } = screen;
    await h.press(KEYS.right);
    const questions = screen.detailRows();
    const talk = screen.talkRows();

    await h.press(KEYS.down, KEYS.down, KEYS.down);

    expect(screen.detailRows()).not.toEqual(questions);
    expect(screen.talkRows()).toEqual(talk);
  });

  it.each([{ keys: [] }, { keys: ['<'] }, { keys: ['>'] }])(
    'scrolls the region under the wheel after the divider keys $keys',
    async ({ keys }) => {
      const { h } = await openLongTalk({ size: { columns: 80, rows: 30 } });
      await h.press(...keys);
      const before = splitPane(h);
      const talkRow = h.cellOf(TALK_TEXT_START).y;

      await h.wheel('up', { x: 4, y: talkRow });
      const talkScrolled = splitPane(h);
      expect(talkScrolled.questions).toEqual(before.questions);
      expect(talkScrolled.talk).not.toEqual(before.talk);

      await h.wheel('down', { x: 4, y: talkRow - 1 });
      const questionsScrolled = splitPane(h);
      expect(questionsScrolled.questions).not.toEqual(before.questions);
      expect(questionsScrolled.talk).toEqual(talkScrolled.talk);
    }
  );

  it('scrolls from what is on screen right after the divider moved', async () => {
    const { h } = await openLongTalk({ size: { columns: 80, rows: 40 } });
    await h.press('>', '>', 'm');
    expect(stripped(splitPane(h).talk)).toContain('message 30');

    await h.press(KEYS.up);

    const { talk } = splitPane(h);
    expect(stripped(talk)).not.toContain('message 30');
    expect(stripped(talk)).toContain('message 28');
  });

  it('lets the wheel over the input scroll the questions while there are no messages', async () => {
    const screen = await openTalk(gateOf(4), { size: SHORT });
    const questions = screen.detailRows();

    await screen.wheelOverTalk('down');

    expect(screen.detailRows()).not.toEqual(questions);
  });

  it('follows the wheel by region when the input outlives the agent', async () => {
    const screen = await openLongTalk();
    const { h } = screen;
    await h.press('m');

    h.app.replaceView(atGate('T-001', gateOf(4)));
    await h.waitForReload();
    const questions = screen.detailRows();
    await screen.wheelOverTalk('up');

    expect(stripped(screen.talkRows())).not.toContain('message 30');
    expect(screen.detailRows()).toEqual(questions);
    expect(h.footerRow().trim()).toBe(TALK_FOOTER);
  });
});

describe('a gate.json rewrite while talking', () => {
  const NEW_QUESTION = 'Which region runs it?';

  /** Replaces the formats question with a new one, above the store question. */
  async function rewriteGate({ h }: GateScreen): Promise<void> {
    const gate = GateFixture.validGate('plan');

    const added = {
      id: 'region',
      header: 'Region',
      question: NEW_QUESTION,
      multiSelect: false,
      options: [
        { label: 'East (Recommended)', description: 'Close to users.' },
        { label: 'West', description: 'Cheaper.' },
      ],
    };

    h.writeTaskFile(
      'T-001',
      'gate.json',
      JSON.stringify({ ...gate, questions: [added, ...gate.questions.slice(0, 1)] })
    );

    await h.waitFor(frame => frame.includes(NEW_QUESTION));
  }

  it('keeps matching picks and the message input', async () => {
    const screen = await openTalk(undefined, { appProps: { pollMs: POLL_MS } });
    const { h } = screen;
    await h.press(KEYS.right, KEYS.enter, KEYS.down, KEYS.down, KEYS.down, KEYS.enter);
    expect(screen.marked()).toEqual(['Redis (Recommended)', 'CSV (Recommended)']);
    await h.press('t');
    await h.type('why');

    await rewriteGate(screen);

    expect(screen.marked()).toEqual(['Redis (Recommended)']);
    expect(h.footerRow().trim()).toBe(TALK_FOOTER);
    await h.type(' so');
    expect(stripped(screen.talkRows())).toContain('> why so');
  });

  it('keeps the keys in an own answer', async () => {
    const screen = await openTalk(undefined, { appProps: { pollMs: POLL_MS } });
    const { h } = screen;
    await h.press(KEYS.right, KEYS.down, KEYS.down, KEYS.enter);
    await h.type('SQL');

    await rewriteGate(screen);

    expect(h.footerRow()).toContain('enter/esc done');
    await h.type('ite');
    expect(screen.detailRows()).toContainEqual(expect.stringMatching(/^ > \(x\) > SQLite/));
  });
});

/** The gate input of T-001 holds `half a thought` when a reload shows T-001 running, off its gate. */
async function leftGate(): Promise<TuiHarness> {
  const { h } = await openTalk(undefined, { appProps: { pollMs: POLL_MS } });
  await h.press('m');
  await h.type('half a thought');

  h.app.replaceView(taskView('T-001', { status: 'running' }));
  await h.waitForReload();

  return h;
}

describe('leaving the message input', () => {
  it('ends with the gate', async () => {
    const h = await leftGate();

    await h.press('s', 'p', 'q');

    expect(h.app.stop).not.toHaveBeenCalled();
    expect(h.app.pause).not.toHaveBeenCalled();
    expect(h.frame()).not.toContain(TALK_TEXT_START);
    expect(h.statusRow()).toContain(LEFT_GATE);
    expect(h.footerRow()).toContain('use the list keys');
  });

  it('keeps the notice through later reloads', async () => {
    const h = await leftGate();

    await h.waitForReload();
    await h.press('s');

    expect(h.statusRow().trim()).toBe(LEFT_GATE);
    expect(h.app.stop).not.toHaveBeenCalled();
  });

  it('gives the list keys back on esc and keeps the draft', async () => {
    const h = await leftGate();
    await h.press('s', 'q');

    await h.press(KEYS.esc);
    expect(h.footerRow()).toContain('enter open');

    await h.press('s');
    expect(h.app.stop.mock.calls.map(([taskId]) => taskId)).toEqual(['T-001']);

    await h.press(KEYS.enter, 't');
    expect(h.activeTab()).toBe('Chat');
    expect(h.frame()).toContain('> half a thought');
  });

  it('gives the list keys back on a click', async () => {
    const h = await leftGate();

    await h.click(h.cellOf('T-001'));
    expect(h.footerRow()).toContain('enter open');

    await h.press('s');
    expect(h.app.stop.mock.calls.map(([taskId]) => taskId)).toEqual(['T-001']);
  });

  it('returns the keys to the list on a click on the row of the task, and on that of another', async () => {
    const gate = GateFixture.validGate('plan');
    const { h } = await openTalk(gate, { others: [atGate('T-002', gate, CAN_TALK)] });

    await h.press('m');
    await h.click(h.cellOf('T-001'));
    expect(h.footerRow().trim()).toBe(LIST_FOOTER);
    expect(h.selectedTaskId()).toBe('T-001');

    await h.press('m');
    await h.type('for the first');
    await h.click(h.cellOf('T-002'));

    expect(h.selectedTaskId()).toBe('T-002');
    expect(h.footerRow().trim()).toBe(LIST_FOOTER);
    expect(h.frame()).not.toContain('for the first');
  });
});
