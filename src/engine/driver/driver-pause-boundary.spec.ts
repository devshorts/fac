import { describe, expect, it, onTestFinished } from 'vitest';

import type { PersonaInput } from '../../testing/temp-repo.js';

import { DriverHarness } from '../../testing/driver-harness.js';
import { TastingWorkflow } from '../../testing/tasting-workflow.js';

const PERSONAS: PersonaInput[] = [
  { name: 'intaker', description: 'Takes in', prompt: 'You take in.' },
  { name: 'planner', description: 'Plans', prompt: 'You plan.' },
];

const STAGES = [
  { name: 'intake', description: 'Intake', persona: 'intaker' },
  { name: 'plan', description: 'Plan', persona: 'planner' },
];

const NOTE = 'paused by skill: reorder';
const doneRun = { turns: [{ text: 'Done.' }] };

function harness(): DriverHarness {
  const created = DriverHarness.create({ workflow: { stages: STAGES }, personas: PERSONAS });
  onTestFinished(() => created.dispose());

  return created;
}

describe('a pause requested while a stage runs', () => {
  it('rests at intake when a pause arrives during the intake turn', async () => {
    const h = harness();
    const task = h.newTask();

    const during = () => {
      h.app.pause(task.id, { source: 'skill', reason: 'reorder' });
    };

    h.runner.enqueue({ turns: [{ text: 'Taken in.', during }] }, doneRun);

    const paused = await h.drive(task.id);

    expect(paused).toMatchObject({ status: 'paused', stage: 'intake', note: NOTE });
    expect(paused.runs.map(run => run.stage)).toEqual(['intake']);
    expect(h.runner.runs).toHaveLength(1);

    h.app.resume(task.id);
    h.runner.enqueue(doneRun, doneRun);
    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.runs.map(run => run.stage)).toEqual(['intake', 'intake', 'plan']);
  });

  it("rests at intake when the pause arrives after the runner's last control check", async () => {
    const h = harness();
    const task = h.newTask();

    const after = () => {
      h.app.pause(task.id, { source: 'skill', reason: 'reorder' });
    };

    h.runner.enqueue({ ...doneRun, after }, doneRun);

    const paused = await h.drive(task.id);

    expect(paused).toMatchObject({ status: 'paused', stage: 'intake', note: NOTE });
    expect(paused.runs.map(run => run.stage)).toEqual(['intake']);
    expect(h.runner.runs).toHaveLength(1);
  });

  it('starts no other persona or stage when a pause arrives during one persona of a group', async () => {
    const h = TastingWorkflow.harness();
    const task = h.newTask();

    const during = () => {
      h.app.pause(task.id, { source: 'skill', reason: 'reorder' });
    };

    h.runner.enqueue(
      TastingWorkflow.cook(),
      ...TastingWorkflow.tasteRound({ salt: { during } }),
      ...TastingWorkflow.tasteRound(),
      TastingWorkflow.serve()
    );

    const paused = await h.drive(task.id);

    expect(paused).toMatchObject({ status: 'paused', stage: 'taste', note: NOTE });
    expect(paused.runs.map(run => run.stage)).toEqual(['cook', 'taste', 'taste', 'taste']);
    expect(h.runner.runs).toHaveLength(4);
  });
});

describe('a pause requested while a chat runs on a resting task', () => {
  it('records the pause source and reason in the note', async () => {
    const h = harness();
    const task = h.newTask();

    const rest = () => {
      h.app.pause(task.id, { source: 'tui' });
    };

    h.runner.enqueue({ turns: [{ text: 'Taken in.', during: rest }] });
    await h.drive(task.id);

    const during = () => {
      h.app.pause(task.id, { source: 'skill', reason: 'reorder' });
    };

    h.app.resume(task.id);
    h.app.say(task.id, 'what is left?');
    h.runner.enqueue({ turns: [{ text: 'Nothing.', during }] });

    const paused = await h.drive(task.id);

    expect(paused).toMatchObject({ status: 'paused', stage: 'intake', note: NOTE });
    expect(h.runner.runs).toHaveLength(2);

    expect(h.runner.runs[1]?.request).toMatchObject({
      firstMessage: 'what is left?',
      resumeSessionId: h.runner.runs[0]?.sessionId,
    });
  });
});
