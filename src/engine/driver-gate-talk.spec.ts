import { describe, expect, it, onTestFinished } from 'vitest';

import type { DriverHarness } from '../testing/driver-harness.js';
import type { ScriptedRun } from '../testing/fake-runner.js';

import { GateFixture } from '../testing/gate-fixture.js';
import { heldMessagesNote, RESUME_FAILURE_REASONS } from './held-messages.js';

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

  it('is held when the session is gone, and a reply replaces it', async () => {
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
    expect(revision).toContain('Use the first store.');
    expect(revision).not.toContain(QUESTION);
  });
});
