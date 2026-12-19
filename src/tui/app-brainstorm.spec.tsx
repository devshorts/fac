import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { agentRun, taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { brainstormMessage } from '../views/brainstorm-text.js';

const WIDE: TuiHarnessOptions = { size: { columns: 160, rows: 40 } };

const SESSION_RUN = {
  ...agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' }),
  sessionId: 'sess-1',
};

const HELD: TaskViewOptions = {
  status: 'brainstorming',
  runs: [SESSION_RUN],
  brainstorm: { held: { next: 'gate', talked: false } },
};

async function started(views: TaskView[]): Promise<TuiHarness> {
  const h = TuiHarness.create(views, WIDE);

  onTestFinished(() => {
    h.dispose();
  });

  await h.start();

  return h;
}

describe('the brainstorm key', () => {
  it.each<{ name: string; task: TaskViewOptions; on: boolean }>([
    { name: 'running', task: { status: 'running' }, on: true },
    { name: 'ready', task: { status: 'ready', runs: [SESSION_RUN] }, on: true },
    { name: 'paused', task: { status: 'paused' }, on: true },
    { name: 'gated', task: { status: 'awaiting_gate' }, on: true },
    { name: 'held', task: HELD, on: false },
    { name: 'running with the mode on', task: { status: 'running', brainstorm: {} }, on: false },
  ])('H toggles the mode of a $name task', async ({ task, on }) => {
    const view = taskView('T-001', task);
    const h = await started([view]);

    await h.press('H');

    expect(h.app.setBrainstorm).toHaveBeenCalledExactlyOnceWith('T-001', on);
    await h.waitFor(() => h.statusRow().includes(brainstormMessage(view.task, on)));
  });
});

describe('a task in brainstorm mode', () => {
  it.each([
    { name: 'held', task: HELD, word: 'brainstorming', listWord: 'brainstorming' },
    {
      name: 'running with the mode on',
      task: { status: 'running', brainstorm: {} },
      word: 'running (brainstorm)',
      listWord: 'running (brai...',
    },
  ] as const)('shows the mode of a $name task in the list and the task view', async ({ task, word, listWord }) => {
    const h = await started([taskView('T-001', task)]);

    await h.waitFor(frame => frame.includes(listWord));
    const list = h.frame();
    await h.press(KEYS.enter);
    await h.waitFor(frame => frame.includes('Overview'));

    expect(list.split('\n').find(line => line.includes('T-001'))).toContain(listWord);
    expect(h.frame()).toContain(` ${word} `);
  });

  it('sends a message to a held task with say', async () => {
    const h = await started([taskView('T-001', HELD)]);
    await h.waitFor(frame => frame.includes('> m: talk with the agent'));

    await h.press('m');
    await h.type('Why two tables?');
    const footer = h.footerRow();
    await h.press(KEYS.enter);

    expect(footer).toContain('enter send');
    expect(footer).not.toMatch(/pause|resume|start/);
    await h.waitFor(() => h.statusRow().includes('Sent to T-001.'));
    expect(h.app.say).toHaveBeenCalledExactlyOnceWith('T-001', 'Why two tables?');
    expect(h.app.resume).not.toHaveBeenCalled();
    expect(h.app.reply).not.toHaveBeenCalled();
  });
});
