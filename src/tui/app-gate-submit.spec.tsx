import { describe, expect, it, onTestFinished } from 'vitest';

import { buildProgram } from '../cli/program.js';
import { FactoryError } from '../engine/errors.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { GateScreen, WIDE } from '../testing/gate-screen.js';
import { RecordingCliContext } from '../testing/recording-cli-context.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const GATE_FOOTER = 'enter pick  a submit  esc back to list  ? help';
const NO_QUESTIONS_FOOTER = 'a approve  esc back to list  ? help';
const LIST_FOOTER = 'enter open';

/** Question 1 answered twice, so its second option stays, and question 2 once. */
async function twoAnswered(): Promise<GateScreen> {
  const screen = await GateScreen.open(GateFixture.fourByFour('plan'), { size: { columns: 120, rows: 130 } });
  await screen.h.press(KEYS.right, KEYS.enter, KEYS.down, KEYS.enter);
  await screen.h.press(KEYS.down, KEYS.down, KEYS.down, KEYS.down, KEYS.enter);
  expect(screen.marked()).toEqual(['Choice 1.2', 'Choice 2.1 (Recommended)']);

  return screen;
}

describe('sending the answers of a gate', () => {
  it.each([
    { name: 'n', key: 'n' },
    { name: 'esc', key: KEYS.esc },
  ])('sends nothing and keeps the picks on $name', async ({ key }) => {
    const screen = await twoAnswered();
    const { h } = screen;
    const marked = screen.marked();

    await h.press('a');
    expect(h.statusRow().trim()).toBe('Send 2 of 4 answers for T-001? y/n');
    expect(h.footerRow().trim()).toBe('y send  n/esc cancel');
    expect(h.selectedTaskId()).toBe('T-001');
    expect(screen.detailFocused()).toBe(true);
    expect(screen.marked()).toEqual(marked);

    await h.press(key);
    expect(h.app.answer).not.toHaveBeenCalled();
    expect(h.statusRow().trim()).toBe('Nothing sent; your picks stay.');
    expect(screen.marked()).toEqual(marked);
    expect(h.footerRow().trim()).toBe(GATE_FOOTER);
  });

  it('sends the answers once, forgets the picks and returns the keys to the list', async () => {
    const screen = await twoAnswered();
    const { h } = screen;

    await h.press('a', 'y');

    expect(h.app.answer.mock.calls).toEqual([
      ['T-001', { answers: { 'question-1': 'Choice 1.2', 'question-2': ['Choice 2.1 (Recommended)'] } }, 'tui'],
    ]);

    expect(h.statusRow().trim()).toBe(
      'Answered T-001; the stage revises once, then the task goes past the gate unless fac holds it.' +
        ' A driver started for it.'
    );

    expect(h.selectedTaskId()).toBe('T-001');
    expect(h.footerRow()).toContain(LIST_FOOTER);
    expect(screen.marked()).toEqual([]);
    expect(screen.detailRows()[0]).toContain('0 of 4 answered');
  });

  it('says why nothing is sent when no question is answered', async () => {
    const { h } = await GateScreen.open(GateFixture.validGate('plan'));

    await h.press(KEYS.right, 'a');

    expect(h.statusRow().trim()).toBe('T-001: no question is answered yet.');
    expect(h.footerRow().trim()).toBe(GATE_FOOTER);

    await h.press('y');
    expect(h.app.answer).not.toHaveBeenCalled();
  });

  it('counts a pick made in the same read', async () => {
    const { h } = await GateScreen.open(GateFixture.validGate('plan'));
    await h.press(KEYS.right);

    await h.press(`${KEYS.enter}${KEYS.down}a`);

    expect(h.statusRow().trim()).toBe('Send 1 of 2 answers for T-001? y/n');
  });

  it('keeps the picks and the keys when the answers are refused', async () => {
    const screen = await twoAnswered();
    const { h } = screen;
    const marked = screen.marked();

    h.app.answer.mockImplementation(() => {
      throw new FactoryError('boom');
    });

    await h.press('a', 'y');

    expect(h.statusRow().trim()).toBe('boom');
    expect(screen.marked()).toEqual(marked);
    expect(h.footerRow().trim()).toBe(GATE_FOOTER);
  });

  it('writes the reply fac answer writes', async () => {
    const driver = GateFixture.harness();
    onTestFinished(() => driver.dispose());
    const files = { 'gate.json': GateFixture.validGateFile() };
    const answeredHere = await GateFixture.awaitingTask(driver, files);
    const answeredInShell = await GateFixture.awaitingTask(driver, files);

    const h = TuiHarness.over(driver.app, { size: WIDE });

    onTestFinished(() => {
      h.dispose();
    });

    await h.start();

    for (let moves = 0; moves < 3 && h.selectedTaskId() !== answeredHere.id; moves += 1) {
      await h.press(KEYS.down);
    }
    expect(h.selectedTaskId()).toBe(answeredHere.id);

    await h.press(KEYS.right, KEYS.enter, KEYS.down, KEYS.down, KEYS.down, KEYS.down, KEYS.enter);
    await h.press(KEYS.down, KEYS.enter, ' XML', KEYS.enter, 'a');
    expect(h.statusRow()).toContain(`Send 2 of 2 answers for ${answeredHere.id}? y/n`);
    await h.press('y');

    const json = JSON.stringify({ answers: { store: 'Redis (Recommended)', formats: ['JSON', 'XML'] } });

    await buildProgram(new RecordingCliContext(driver.app)).parseAsync(['answer', answeredInShell.id, '--json', json], {
      from: 'user',
    });

    const repliesOf = (taskId: string) =>
      driver.store.readInbox(taskId, 0).events.flatMap(event => (event.type === 'reply' ? [event] : []));

    const [here, ...moreHere] = repliesOf(answeredHere.id);
    const [inShell] = repliesOf(answeredInShell.id);

    expect(moreHere).toEqual([]);
    expect(here?.source).toBe('tui');
    expect(here?.answers).toHaveLength(2);
    expect({ text: here?.text, answers: here?.answers }).toEqual({ text: inShell?.text, answers: inShell?.answers });
  });
});

describe('a gate with no questions', () => {
  const gate = { ...GateFixture.validGate('plan'), questions: [] };

  it('is approved on the dashboard after a confirm', async () => {
    const screen = await GateScreen.open(gate);
    const { h } = screen;
    h.writeTaskFile('T-001', 'plan.md', 'The plan.');

    await h.press(KEYS.right, 'a');
    expect(h.statusRow().trim()).toBe('Approve plan for T-001? y/n');
    expect(h.footerRow().trim()).toBe('y confirm  n/esc cancel');
    expect(h.selectedTaskId()).toBe('T-001');
    expect(h.app.approve).not.toHaveBeenCalled();

    await h.press('y');
    expect(h.app.approve.mock.calls).toEqual([['T-001', 'tui']]);
    expect(h.statusRow().trim()).toBe('Approved plan for T-001. A driver started for it.');
    expect(h.selectedTaskId()).toBe('T-001');
    expect(h.footerRow()).toContain(LIST_FOOTER);
  });

  it('keeps the keys when the approval is cancelled', async () => {
    const { h } = await GateScreen.open(gate);

    await h.press(KEYS.right, 'a', 'n');

    expect(h.app.approve).not.toHaveBeenCalled();
    expect(h.statusRow().trim()).toBe('Approval cancelled.');
    expect(h.footerRow().trim()).toBe(NO_QUESTIONS_FOOTER);
  });
});
