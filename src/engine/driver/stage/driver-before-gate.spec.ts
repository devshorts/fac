import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';
import type { DriverHarness } from '../../../testing/driver-harness.js';

import { GateFixture, STORE_QUESTION } from '../../../testing/gate-fixture.js';
import { type TasteOptions, TastingWorkflow } from '../../../testing/tasting-workflow.js';

const GATE = 'Approve or reply to continue past "synthesize"';
const GATE_FILES = { 'gate.json': GateFixture.validGateFile() };
const BUILT = { turns: [{ text: 'Built.' }] };

function harness(beforeGate: { run: string; maxMinutes?: number }): DriverHarness {
  const h = GateFixture.harness({ beforeGate });

  onTestFinished(() => h.dispose());

  return h;
}

function kinds(task: TaskState): string[] {
  return task.runs.map(run => run.kind);
}

describe('beforeGate', () => {
  it('runs before the task waits', async () => {
    const h = harness({ run: 'echo "$FAC_TASK_ID" >> "$FAC_TASK_DIR/ran"' });

    const waiting = await GateFixture.awaitingTask(h, GATE_FILES);

    expect(h.taskFile(waiting.id, 'ran')).toBe(`${waiting.id}\n`);
    expect(waiting.note).toBe(GATE);
    expect(waiting.beforeGateFailed).toBeUndefined();

    expect(waiting.runs.map(({ stage, kind }) => ({ stage, kind }))).toEqual([
      { stage: 'synthesize', kind: 'persona' },
      { stage: 'synthesize', kind: 'before-gate' },
    ]);
  });

  it.each([
    { name: 'its last non-blank line', run: 'echo trying; echo no login; echo; exit 1', reason: 'no login' },
    { name: 'the exit code without output', run: 'exit 3', reason: 'the beforeGate command exited with code 3' },
  ])('keeps the gate and notes $name when the command fails', async ({ run, reason }) => {
    const waiting = await GateFixture.awaitingTask(harness({ run }), GATE_FILES);

    expect(waiting).toMatchObject({ note: `${GATE}. ${reason}`, beforeGateFailed: true });
  });

  it('adds the reason after the note of a gate without questions', async () => {
    const waiting = await GateFixture.awaitingTask(harness({ run: 'echo no login; exit 1' }), {});

    expect(waiting.note).toMatch(/only in markdown .* in the task folder\. no login$/);
  });

  it('clears the failure with the next reply', async () => {
    const h = harness({ run: 'test -e "$FAC_TASK_DIR/login" || { echo no login; exit 1; }' });
    const { id } = await GateFixture.awaitingTask(h, GATE_FILES);

    h.app.reply(id, 'Again.', 'cli');
    h.runner.enqueue(GateFixture.synthRun({ ...GATE_FILES, login: 'yes' }));
    const waiting = await h.drive(id);

    expect(waiting).toMatchObject({ status: 'awaiting_gate', note: GATE });
    expect(waiting.beforeGateFailed).toBeUndefined();
  });

  it('stops a command that runs too long', async () => {
    const waiting = await GateFixture.awaitingTask(harness({ run: 'sleep 30', maxMinutes: 0.001 }), GATE_FILES);

    expect(waiting).toMatchObject({
      note: `${GATE}. the beforeGate command stopped after 0.001 minutes`,
      beforeGateFailed: true,
    });
  });

  it("pauses the task on a person's stop", async () => {
    const h = harness({ run: 'touch "$FAC_TASK_DIR/started"; sleep 30' });
    const { id } = h.newTask();
    h.runner.enqueue(GateFixture.synthRun(GATE_FILES));

    const driving = h.drive(id);

    await vi.waitFor(
      () => {
        expect(h.taskFile(id, 'started')).toBe('');
      },
      { timeout: 20_000 }
    );

    h.append(id, { type: 'stop', at: h.at() });

    expect(await driving).toMatchObject({ status: 'paused', note: 'stopped by user' });
  });

  it('does not run when the persona needs no human', async () => {
    const h = harness({ run: 'true' });
    const task = h.newTask();
    h.runner.enqueue(GateFixture.synthRun({}, 'NO'), BUILT);

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(kinds(done)).toEqual(['persona', 'persona']);
  });

  it('passes the picked option to the persona, then goes on', async () => {
    const h = harness({ run: 'true' });
    const { id } = await GateFixture.awaitingTask(h, GATE_FILES);

    h.app.answer(id, { answers: { store: 'Postgres' } }, 'cli');
    h.runner.enqueue(GateFixture.synthRun({}, 'NO'), BUILT);
    const done = await h.drive(id);

    const [first, revision] = h.runner.runs;
    expect(revision?.request.firstMessage).toContain(`${STORE_QUESTION} -> Postgres`);
    expect(revision?.request.resumeSessionId).toBe(first?.sessionId);
    expect(done.status).toBe('done');
    expect(kinds(done)).toEqual(['persona', 'before-gate', 'persona', 'persona']);
  });

  it('sends a reply to the sessions of every persona of a group', async () => {
    const h = TastingWorkflow.harness({ taste: { gate: 'human', beforeGate: { run: 'true' } } });
    const { id } = await TastingWorkflow.waitingTask(h);
    const first = h.runner.runs.slice(1).map(run => run.sessionId);

    h.app.reply(id, 'Again.', 'cli');
    const again: TasteOptions = { notes: 'tasted again' };
    h.runner.enqueue(...TastingWorkflow.tasteRound({ salt: again, heat: again, sour: again }));
    const waiting = await h.drive(id);

    expect(waiting.status).toBe('awaiting_gate');
    expect(h.runner.runs.slice(4).map(run => run.request.resumeSessionId)).toEqual(first);
  });
});
