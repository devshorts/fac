import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';
import type { DriverHarness } from '../../../testing/driver-harness.js';
import type { ScriptedRun } from '../../../testing/fake-runner.js';

import { AdvancingClockEnv } from '../../../testing/advancing-clock-env.js';
import { type TasteRound, type TastingOptions, TastingWorkflow } from '../../../testing/tasting-workflow.js';
import { heldMessagesNote } from '../personas/held-messages.js';

const { cook, serve, tasteRound } = TastingWorkflow;

const MINUTE_MS = 60_000;

function cookFor(sessionCostUsd: number): ScriptedRun {
  return { ...cook(), sessionCostUsd };
}

/** A round whose tasters cost `sessionCostUsd` each. */
function tastesFor(sessionCostUsd: number): TasteRound {
  return { salt: { sessionCostUsd }, heat: { sessionCostUsd }, sour: { sessionCostUsd } };
}

function stagesRun(task: TaskState): string[] {
  return task.runs.map(run => run.stage);
}

function resume(h: DriverHarness, taskId: string): Promise<TaskState> {
  h.append(taskId, { type: 'resume', at: h.at() });

  return h.drive(taskId);
}

/** A harness whose clock the test moves. */
function timed(options: TastingOptions): { h: DriverHarness; env: AdvancingClockEnv } {
  const env = new AdvancingClockEnv();

  return { h: TastingWorkflow.harness(options, env), env };
}

describe('TaskDriver run limits', () => {
  it('blocks a run over maxMinutes and keeps its work', async () => {
    const { h, env } = timed({ limits: { run: { maxMinutes: 60 } } });
    const { id } = h.newTask();

    h.runner.enqueue(
      cook({
        during: ({ cwd }) => {
          fs.writeFileSync(path.join(cwd, 'soup.txt'), 'half done');
          env.advance(61 * MINUTE_MS);
        },
      })
    );

    const task = await h.drive(id);

    expect(task).toMatchObject({ status: 'blocked', stage: 'cook' });
    expect(task.note).toContain('maxMinutes: 60 (used 61.0 minutes)');
    expect(task.runs[0]?.note).toContain('reached the run limit maxMinutes');
    expect(fs.readFileSync(path.join(h.worktreePath(task), 'soup.txt'), 'utf8')).toBe('half done');
  });

  it("a stage's limits replace limits.run", async () => {
    const { h, env } = timed({
      limits: { run: { maxCostUsd: 1, maxMinutes: 60 } },
      cook: { limits: { maxMinutes: 120 } },
    });

    const during = () => {
      env.advance(90 * MINUTE_MS);
    };

    h.runner.enqueue({ ...cook({ during }), sessionCostUsd: 5 }, ...tasteRound(), serve());

    const task = await h.drive(h.newTask().id);

    expect(task.status).toBe('done');
    expect(h.runner.runs[0]?.request.maxCostUsd).toBeUndefined();
    expect(h.runner.runs[1]?.request.maxCostUsd).toBe(1);
  });

  it('does not count time at a gate', async () => {
    const { h, env } = timed({ limits: { run: { maxMinutes: 60 } }, taste: { gate: 'human' } });
    const { id } = await TastingWorkflow.waitingTask(h);

    env.advance(600 * MINUTE_MS);
    h.append(id, { type: 'approve', stage: 'taste', at: h.at() });
    h.runner.enqueue(serve());

    expect((await h.drive(id)).status).toBe('done');
  });

  it('blocks a run over maxCostUsd and records what it delivered', async () => {
    const h = TastingWorkflow.harness({ limits: { run: { maxCostUsd: 10 } }, chef: { writes: ['dish.md'] } });
    h.runner.enqueue({ ...cook({ files: { 'dish.md': 'soup' } }), sessionCostUsd: 11 });

    const task = await h.drive(h.newTask().id);

    expect(task).toMatchObject({ status: 'blocked', stage: 'cook' });
    expect(task.note).toContain('run limit maxCostUsd: $10.00 (used $11.00)');
    expect(task.runs).toMatchObject([{ costUsd: 11, delivery: { files: ['dish.md'] } }]);
  });

  it('blocks a run the runner ended on its budget, which delivered nothing', async () => {
    const h = TastingWorkflow.harness({ limits: { run: { maxCostUsd: 10 } } });
    h.runner.enqueue({ ...cook(), budgetReached: true });

    const task = await h.drive(h.newTask().id);

    expect(task.status).toBe('blocked');
    expect(task.note).toContain('run limit maxCostUsd: $10.00 (cost of the last run unknown)');
    expect(task.runs[0]?.delivery).toBeUndefined();
  });

  it('stops a runner without a cost by time only', async () => {
    const { h, env } = timed({ limits: { run: { maxCostUsd: 1, maxMinutes: 60 }, task: { maxCostUsd: 2 } } });

    const during = () => {
      env.advance(61 * MINUTE_MS);
    };

    h.runner.enqueue(cook(), ...tasteRound(), { turns: [{ text: 'Served.', during }] });

    const task = await h.drive(h.newTask().id);

    expect(task).toMatchObject({ status: 'blocked', stage: 'serve' });
    expect(task.note).toContain('maxMinutes');
  });

  it('does not escalate or go back, even when another persona of the round crashes', async () => {
    const h = TastingWorkflow.harness({
      limits: { run: { maxCostUsd: 10 } },
      cook: { escalate: [{ after: 1, model: 'opus' }] },
    });

    h.runner.enqueue(cookFor(1), ...tasteRound({ salt: { exitCode: 2 }, heat: { sessionCostUsd: 11 } }));

    const task = await h.drive(h.newTask().id);

    expect(task).toMatchObject({ status: 'blocked', stage: 'taste', loops: {}, cycles: 0 });
    expect(task.stageFailures).toBeUndefined();
    expect(task.lastFailure).toBeUndefined();
  });

  it('pauses when a person stops the run first', async () => {
    const { h, env } = timed({ limits: { run: { maxMinutes: 60 } } });
    const { id } = h.newTask();

    h.runner.enqueue(
      cook({
        during: () => {
          h.append(id, { type: 'stop', at: h.at() });
          env.advance(61 * MINUTE_MS);
        },
      })
    );

    expect(await h.drive(id)).toMatchObject({ status: 'paused', note: 'stopped by user' });
  });

  it('blocks when the answer to a late message reaches the limit, and keeps the message', async () => {
    const { h, env } = timed({ limits: { run: { maxMinutes: 60 } } });
    const { id } = h.newTask();

    const sayLate = () => {
      h.append(id, { type: 'message', text: 'less salt', at: h.at() });
    };

    const during = () => {
      env.advance(61 * MINUTE_MS);
    };

    h.runner.enqueue({ ...cook(), after: sayLate }, cook({ during }));

    const task = await h.drive(id);

    expect(task).toMatchObject({ status: 'blocked', stage: 'cook', pendingFeedback: 'less salt' });
    expect(task.note).toContain('maxMinutes: 60');
  });
});

describe('TaskDriver task limit', () => {
  it('blocks at the limit and starts no further run', async () => {
    const h = TastingWorkflow.harness({ limits: { task: { maxCostUsd: 5 } } });
    h.runner.enqueue(cookFor(3), ...tasteRound(tastesFor(1)));

    const task = await h.drive(h.newTask().id);

    expect(task).toMatchObject({ status: 'blocked', stage: 'taste' });
    expect(task.note).toContain('task limit maxCostUsd: $5.00 (used $6.00)');
    expect(stagesRun(task)).toEqual(['cook', 'taste', 'taste', 'taste']);
  });

  it('gives a run only what is left of it', async () => {
    const h = TastingWorkflow.harness({ limits: { run: { maxCostUsd: 4 }, task: { maxCostUsd: 5 } } });
    h.runner.enqueue(cookFor(3), ...tasteRound(), serve());

    await h.drive(h.newTask().id);

    expect(h.runner.runs.slice(0, 2).map(run => run.request.maxCostUsd)).toEqual([4, 2]);
  });

  it('runs again after a resume, then blocks with a fresh note', async () => {
    const h = TastingWorkflow.harness({ limits: { task: { maxCostUsd: 5 } } });
    h.runner.enqueue(cookFor(6));
    const first = await h.drive(h.newTask().id);

    h.runner.enqueue(cookFor(7));
    const second = await resume(h, first.id);

    expect(first.note).toContain('(used $6.00)');
    expect(stagesRun(second)).toEqual(['cook', 'cook']);
    expect(second).toMatchObject({ status: 'blocked', costLimitBaseUsd: 6 });
    expect(second.note).toContain('(used $7.00)');
  });

  it('holds a message at a gate once the limit is reached, and starts no run after the approval', async () => {
    const h = TastingWorkflow.harness({ limits: { task: { maxCostUsd: 5 } }, taste: { gate: 'human' } });
    const { id } = await TastingWorkflow.waitingTask(h, tastesFor(1));

    h.append(id, { type: 'message', text: 'Why so salty?', at: h.at() });
    h.runner.enqueue(...tasteRound(tastesFor(3)));
    const chatted = await h.drive(id);

    expect(chatted.status).toBe('awaiting_gate');
    expect(chatted.note).toContain('chat failed for heat: reached the task limit');

    h.append(id, { type: 'message', text: 'And now?', at: h.at() });
    const held = await h.drive(id);

    expect(held).toMatchObject({ status: 'awaiting_gate', pendingFeedback: 'And now?' });
    expect(held.runs).toHaveLength(chatted.runs.length);

    expect(held.note).toContain(
      heldMessagesNote({ stage: 'taste', deliveryFailure: 'reached the task limit maxCostUsd: $5.00 (used $9.00)' })
    );

    h.append(id, { type: 'approve', stage: 'taste', at: h.at() });
    const blocked = await h.drive(id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'serve' });
    expect(stagesRun(blocked)).not.toContain('serve');
  });
});
