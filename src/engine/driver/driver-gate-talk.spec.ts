import { describe, expect, it, onTestFinished } from 'vitest';

import type { ScriptedRun } from '../../testing/fake-runner.js';

import { DriverHarness } from '../../testing/driver-harness.js';
import { GateFixture } from '../../testing/gate-fixture.js';
import { heldMessagesNote, RESUME_FAILURE_REASONS } from './personas/held-messages.js';

const QUESTION = 'What changes if I pick the second store?';
const ANSWER: ScriptedRun = { turns: [{ text: 'You keep one database.' }] };

const UNDELIVERED: ScriptedRun = {
  turns: [
    {
      text: 'Never sent.',
      during: () => {
        throw new Error('runner crashed');
      },
    },
  ],
};

const SESSION_GONE: ScriptedRun = { resumeFailure: 'session-missing', turns: [{ text: '' }] };

function inboxLine(text: string): string {
  return JSON.stringify({ type: 'message', text, at: '2026-01-01T00:00:00.000Z' });
}

function gateHarness(): DriverHarness {
  const h = GateFixture.harness();

  onTestFinished(() => h.dispose());

  return h;
}

describe('a message at a gate', () => {
  it('is answered by the session of the stage and leaves the gate open', async () => {
    const h = gateHarness();
    const gated = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    const gateFile = h.taskFile(gated.id, 'gate.json');

    h.app.say(gated.id, QUESTION);
    h.runner.enqueue(ANSWER);
    const asked = await h.drive(gated.id);

    expect(asked).toMatchObject({ status: 'awaiting_gate', stage: gated.stage, note: gated.note });
    expect(asked.pendingFeedback).toBeUndefined();
    expect(h.taskFile(gated.id, 'gate.json')).toBe(gateFile);

    expect(h.runner.runs[1]?.request).toMatchObject({
      firstMessage: QUESTION,
      resumeSessionId: h.runner.runs[0]?.sessionId,
    });
  });

  it('keeps the scope of the session it resumes', async () => {
    const h = gateHarness();
    const gated = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    const runs = gated.runs.map(run => (run.sessionId === undefined ? run : { ...run, scope: 'a/b' }));
    h.store.save({ ...gated, runs });

    h.app.say(gated.id, QUESTION);
    h.runner.enqueue(ANSWER);
    const asked = await h.drive(gated.id);

    expect(asked.runs.at(-1)).toMatchObject({ newInput: 'chat', scope: 'a/b' });
    expect(h.runner.runs[1]?.request.sessionName).toMatch(/ for a\/b\)$/);
  });

  it('leaves the gate open when the run before the gate could not take it', async () => {
    const h = gateHarness();
    const task = h.newTask();

    const sayLate = () => {
      h.app.say(task.id, QUESTION);
    };

    h.runner.enqueue({ ...GateFixture.synthRun(), after: sayLate }, UNDELIVERED, ANSWER);
    const gated = await h.drive(task.id);

    expect(gated).toMatchObject({ status: 'awaiting_gate', stage: 'synthesize' });
    expect(gated.pendingFeedback).toBeUndefined();
    expect(h.runner.runs.map(run => run.request.firstMessage).slice(1)).toEqual([QUESTION, QUESTION]);
  });

  it('sent during a gated command stage reaches the next agent after the approval', async () => {
    const h = DriverHarness.create({
      workflow: {
        stages: [
          {
            name: 'lint',
            description: 'Lint',
            run: `echo '${inboxLine(QUESTION)}' >> "$FAC_TASK_DIR/inbox.jsonl"`,
            gate: 'human',
          },
          { name: 'build', description: 'Build', persona: 'builder' },
        ],
      },
      personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
    });

    onTestFinished(() => h.dispose());
    const task = h.newTask();

    const gated = await h.drive(task.id);

    expect(gated).toMatchObject({ status: 'awaiting_gate', stage: 'lint', pendingFeedback: QUESTION });

    h.runner.enqueue({ turns: [{ text: 'Done.' }] });
    h.app.approve(task.id, 'cli');
    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.pendingFeedback).toBeUndefined();
    expect(h.runner.runs[0]?.request.firstMessage).toContain(QUESTION);
  });

  it('sent during a gated command stage reaches the agent after a second command stage', async () => {
    const h = DriverHarness.create({
      workflow: {
        stages: [
          {
            name: 'lint',
            description: 'Lint',
            run: `echo '${inboxLine(QUESTION)}' >> "$FAC_TASK_DIR/inbox.jsonl"`,
            gate: 'human',
          },
          { name: 'check', description: 'Check', run: 'true' },
          { name: 'build', description: 'Build', persona: 'builder' },
        ],
      },
      personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
    });

    onTestFinished(() => h.dispose());
    const task = h.newTask();

    const gated = await h.drive(task.id);

    expect(gated).toMatchObject({ status: 'awaiting_gate', stage: 'lint', pendingFeedback: QUESTION });

    h.runner.enqueue({ turns: [{ text: 'Done.' }] });
    h.app.approve(task.id, 'cli');
    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.heldFeedback).toBeUndefined();
    expect(h.runner.runs[0]?.request.firstMessage).toContain(QUESTION);
  });

  it('is held when the session is gone, and a reply joins it', async () => {
    const h = gateHarness();
    const gated = await GateFixture.awaitingTask(h, {});

    h.app.say(gated.id, QUESTION);
    h.runner.enqueue(SESSION_GONE);
    const held = await h.drive(gated.id);

    expect(held).toMatchObject({ status: 'awaiting_gate', pendingFeedback: QUESTION });

    expect(held.note).toContain(
      heldMessagesNote({ stage: gated.stage, deliveryFailure: RESUME_FAILURE_REASONS['session-missing'] })
    );

    h.app.reply(gated.id, 'Use the first store.', 'cli');
    h.runner.enqueue(GateFixture.synthRun());
    await h.drive(gated.id);

    const revision = h.runner.runs[2]?.request.firstMessage;
    expect(revision).toContain(`${QUESTION}\n\nUse the first store.`);
  });
});
