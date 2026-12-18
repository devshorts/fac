import { createHash } from 'node:crypto';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';
import type { ScriptedRun } from '../../../testing/fake-runner.js';

import { CoarseFileClock } from '../../../testing/coarse-file-clock.js';
import { DriverHarness } from '../../../testing/driver-harness.js';

/** A held parent task (T-001) and the parts of it that a test adds, in a repo whose workflow is plan -> build. */
class SplitFixture {
  readonly h = DriverHarness.create({
    workflow: {
      stages: [
        { name: 'plan', description: 'Plan', persona: 'planner' },
        { name: 'build', description: 'Build', persona: 'builder' },
      ],
    },
    personas: [
      { name: 'planner', description: 'Plans', prompt: 'You plan.' },
      { name: 'builder', description: 'Builds', prompt: 'You build.' },
    ],
  });
  readonly parent = this.h.newTask('Add billing');

  addPart(title: string, after: string[] = []): TaskState {
    return this.h.newPart(this.parent.id, title, after);
  }

  /** The first message of each run so far. */
  prompts(): string[] {
    return this.h.runner.runs.map(run => run.request.firstMessage);
  }
}

/** Disposed when the test ends. */
function split(): SplitFixture {
  const fixture = new SplitFixture();

  onTestFinished(() => fixture.h.dispose());

  return fixture;
}

describe('the prompt of a task with a parent', () => {
  it("shows each sibling's status as of the run's start", async () => {
    const tasks = split();
    const task = tasks.addPart('Add invoices');
    const sibling = tasks.addPart('Add export', [task.id]);

    const during = () => {
      tasks.h.setStatus(sibling.id, 'done');
    };

    tasks.h.runner.enqueue({ turns: [{ text: 'Planned.', during }] }, { turns: [{ text: 'Built.' }] });

    await tasks.h.drive(task.id);

    const [plan, build] = tasks.prompts();
    expect(plan).toContain('This task is a part of T-001 Add billing.');
    expect(plan).toContain('- T-003 Add export (status ready, branch factory/T-003-add-export)');
    expect(plan).toContain('Directly after this task: T-003');
    expect(build).toContain('- T-003 Add export (status done, branch factory/T-003-add-export)');
  });

  it('names a deleted parent by id and still lists the siblings', async () => {
    const tasks = split();
    const task = tasks.addPart('Add invoices');
    tasks.addPart('Add export');
    tasks.h.deleteFinished(tasks.parent.id);
    tasks.h.runner.enqueue({ turns: [{ text: 'Planned.' }] }, { turns: [{ text: 'Built.' }] });

    await tasks.h.drive(task.id);

    const [plan] = tasks.prompts();
    expect(plan).toContain('This task is a part of T-001 (its title is no longer available).');
    expect(plan).toContain('- T-003 Add export (status ready, branch factory/T-003-add-export)');
  });
});

/** A harness over a repo whose only stage has a planner write plan.md, disposed when the test ends. */
function planHarness(gate: 'auto' | 'human' = 'auto'): DriverHarness {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'plan', description: 'Plan it', persona: 'planner', gate }] },
    personas: [{ name: 'planner', description: 'Plans', prompt: 'You plan.', writes: ['plan.md'] }],
  });

  onTestFinished(() => h.dispose());

  return h;
}

function planFile(h: DriverHarness, task: TaskState): string {
  return path.join(h.repo.paths.taskDir(task.id), 'plan.md');
}

/** Drives a run that writes `# Plan` on the clock and gets the messages, then a pause, before its turn ends. */
async function planAndPause(
  h: DriverHarness,
  task: TaskState,
  { clock = new CoarseFileClock(), messages = [] }: { clock?: CoarseFileClock; messages?: string[] } = {}
): Promise<void> {
  const during = () => {
    clock.write(planFile(h, task), '# Plan');

    for (const text of messages) {
      h.append(task.id, { type: 'message', text, at: h.at() });
    }
    h.append(task.id, { type: 'pause', at: h.at() });
  };

  h.runner.enqueue({ turns: [{ text: 'Planned.', during }] });
  const paused = await h.drive(task.id);
  expect(paused).toMatchObject({ status: 'paused', stage: 'plan' });
}

/** Resumes the task and drives a plan run that writes nothing. */
function resumeIdle(h: DriverHarness, task: TaskState): Promise<TaskState> {
  h.app.resume(task.id);
  h.runner.enqueue({ turns: [{ text: 'Nothing to change.' }] });

  return h.drive(task.id);
}

/** A run that is stopped before its only turn ends; it writes the files first. */
function stoppedRun(h: DriverHarness, task: TaskState, files: Record<string, string> = {}): ScriptedRun {
  const during = () => {
    h.append(task.id, { type: 'stop', at: h.at() });
  };

  return { turns: [{ text: 'Planning.', files, during }] };
}

/** Resumes the task and drives a plan run that is stopped. */
async function resumeAndStop(h: DriverHarness, task: TaskState, files?: Record<string, string>): Promise<void> {
  h.app.resume(task.id);
  h.runner.enqueue(stoppedRun(h, task, files));

  expect(await h.drive(task.id)).toMatchObject({ status: 'paused', stage: 'plan' });
}

const UNWRITTEN = { status: 'blocked', note: 'planner did not write plan.md' };

describe('the check that a persona wrote its outputs', () => {
  it.each([
    { rewrite: 'a rewrite', content: '# Plan v2' },
    { rewrite: 'a rewrite with identical content', content: '# Plan' },
  ])('accepts $rewrite in the same file clock tick as the previous write', async ({ content }) => {
    const h = planHarness();
    const clock = new CoarseFileClock();
    const task = h.newTask();
    await planAndPause(h, task, { clock, messages: ['split it in two'] });
    h.app.resume(task.id);

    const during = () => {
      clock.write(planFile(h, task), content);
    };

    h.runner.enqueue({ turns: [{ text: 'Planned again.', during }] });
    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(h.taskFile(task.id, 'plan.md')).toBe(content);
  });

  it('accepts a new file stamped with a tick before the run started', async () => {
    const h = planHarness();
    const clock = new CoarseFileClock();
    const task = h.newTask();

    const during = () => {
      clock.write(planFile(h, task), '# Plan');
    };

    h.runner.enqueue({ turns: [{ text: 'Planned.', during }] });
    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
  });
});

describe('the output check of a run that repeats a finished one after a pause', () => {
  it('opens the gate when the run leaves the file as it was', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    await planAndPause(h, task);

    const gated = await resumeIdle(h, task);

    expect(gated).toMatchObject({ status: 'awaiting_gate', stage: 'plan' });
    expect(h.taskFile(task.id, 'plan.md')).toBe('# Plan');
  });

  it('still accepts the file after a second pause', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    await planAndPause(h, task);
    h.app.resume(task.id);

    const during = () => {
      h.append(task.id, { type: 'pause', at: h.at() });
    };

    h.runner.enqueue({ turns: [{ text: 'Nothing to change.', during }] });
    await h.drive(task.id);

    expect(await resumeIdle(h, task)).toMatchObject({ status: 'awaiting_gate', stage: 'plan' });
  });

  it('opens the gate when the finished run had already acted on the reply', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': '# Draft' } }] });
    await h.drive(task.id);
    h.app.reply(task.id, 'split it in two', 'cli');
    await planAndPause(h, task);

    expect(await resumeIdle(h, task)).toMatchObject({ status: 'awaiting_gate', stage: 'plan' });
  });

  it('blocks when the file is gone', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    await planAndPause(h, task);
    h.store.removeTaskFile(task.id, 'plan.md');

    expect(await resumeIdle(h, task)).toMatchObject(UNWRITTEN);
  });

  it('blocks when a message waits for the run', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    await planAndPause(h, task, { messages: ['split it in two'] });

    expect(await resumeIdle(h, task)).toMatchObject(UNWRITTEN);
  });

  it('blocks when a message was sent to the paused task', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    await planAndPause(h, task);
    h.app.say(task.id, 'split it in two');
    h.runner.enqueue({ turns: [{ text: 'Will do.' }] });
    await h.drive(task.id);

    expect(await resumeIdle(h, task)).toMatchObject(UNWRITTEN);
  });

  it.each<{ end: string; rerun: (h: DriverHarness, task: TaskState) => Promise<void> }>([
    { end: 'was stopped', rerun: resumeAndStop },
    {
      end: 'exited non-zero',
      rerun: async (h, task) => {
        h.app.resume(task.id);
        h.runner.enqueue({ turns: [{ text: 'Planning.' }], exitCode: 2 });

        expect(await h.drive(task.id)).toMatchObject({ status: 'failed', note: 'planner exited with code 2' });
      },
    },
    {
      end: 'was interrupted',
      rerun: async (h, task) => {
        h.app.resume(task.id);
        const driver = h.driver();
        let interrupted: Promise<void> | undefined;
        h.runner.enqueue({ turns: [{ text: 'Planning.', during: () => void (interrupted = driver.interrupt()) }] });

        await h.drive(task.id, driver);
        await interrupted;

        expect(h.task(task.id)).toMatchObject({ status: 'paused', note: 'driver interrupted' });
      },
    },
  ])('opens the gate after a re-run that $end', async ({ rerun }) => {
    const h = planHarness('human');
    const task = h.newTask();
    await planAndPause(h, task);
    await rerun(h, task);

    expect(await resumeIdle(h, task)).toMatchObject({ status: 'awaiting_gate', stage: 'plan' });
    expect(h.taskFile(task.id, 'plan.md')).toBe('# Plan');
  });

  it('blocks when a stopped re-run left the file half-edited', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    await planAndPause(h, task);
    await resumeAndStop(h, task, { 'plan.md': '# Pl' });

    const blocked = await resumeIdle(h, task);

    expect(blocked).toMatchObject(UNWRITTEN);
    const digest = createHash('sha256').update('# Plan').digest('hex');
    expect(blocked.runs[0]?.delivery?.digests).toEqual({ 'plan.md': digest });
  });

  it('blocks when a message was sent after a stopped re-run', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    await planAndPause(h, task);
    await resumeAndStop(h, task);
    h.app.say(task.id, 'split it in two');
    h.runner.enqueue({ turns: [{ text: 'Will do.' }] });
    await h.drive(task.id);

    const blocked = await resumeIdle(h, task);

    expect(blocked).toMatchObject(UNWRITTEN);
    expect(blocked.runs.map(run => run.newInput)).toEqual([undefined, undefined, 'chat', undefined]);
  });

  it('blocks when the stopped re-run had taken a message', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    await planAndPause(h, task);
    h.app.resume(task.id);

    const during = () => {
      h.append(task.id, { type: 'message', text: 'split it in two', at: h.at() });
    };

    h.runner.enqueue({ turns: [{ text: 'Planning.', during }, ...stoppedRun(h, task).turns] });
    await h.drive(task.id);

    const blocked = await resumeIdle(h, task);

    expect(blocked).toMatchObject(UNWRITTEN);
    expect(blocked.runs.map(run => run.newInput)).toEqual([undefined, 'message', undefined]);
  });

  it('blocks when a stopped revision had the same words as the last reply', async () => {
    const h = planHarness('human');
    const task = h.newTask();

    h.runner.enqueue(
      { turns: [{ text: 'Planned.', files: { 'plan.md': '# Draft' } }] },
      { turns: [{ text: 'Planned again.', files: { 'plan.md': '# Plan' } }] },
      stoppedRun(h, task)
    );

    await h.drive(task.id);
    h.app.reply(task.id, 'try again', 'cli');
    await h.drive(task.id);
    h.app.reply(task.id, 'try again', 'cli');
    await h.drive(task.id);

    const blocked = await resumeIdle(h, task);

    expect(blocked).toMatchObject(UNWRITTEN);
    expect(blocked.runs[2]).toMatchObject({ newInput: 'feedback' });
  });
});

describe('the output check of a run that repeats no finished one', () => {
  it('blocks a revision that leaves the file as it was', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': '# Plan' } }] });
    await h.drive(task.id);

    h.app.reply(task.id, 'split it in two', 'cli');
    h.runner.enqueue({ turns: [{ text: 'Nothing to change.' }] });

    expect(await h.drive(task.id)).toMatchObject(UNWRITTEN);
  });

  it('blocks when the earlier run was stopped', async () => {
    const h = planHarness('human');
    const task = h.newTask();
    h.runner.enqueue(stoppedRun(h, task, { 'plan.md': '# Pl' }));
    await h.drive(task.id);

    expect(await resumeIdle(h, task)).toMatchObject(UNWRITTEN);
  });
});
