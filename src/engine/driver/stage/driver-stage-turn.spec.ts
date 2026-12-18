import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { RunRecord, TaskState } from '../../../tasks/task-state.js';

import { DriverHarness } from '../../../testing/driver-harness.js';
import { requiredValue } from '../../../testing/required-value.js';
import { turnWaitNote } from './turn-wait-note.js';

const WAIT_MS = 10_000;

/** Tasks whose only stage is exclusive and runs until the test lets it finish. */
class ExclusiveStage {
  readonly h = DriverHarness.create({
    workflow: {
      stages: [
        {
          name: 'ship',
          description: 'Ship',
          exclusive: true,
          run: `cd "$FAC_REPO_ROOT"
            touch "started-$FAC_TASK_ID"
            while [ ! -e "finish-$FAC_TASK_ID" ]; do sleep 0.05; done`,
        },
      ],
    },
    personas: [],
  });

  constructor() {
    onTestFinished(() => this.h.dispose());
  }

  finish(task: TaskState): void {
    fs.writeFileSync(path.join(this.h.repo.root, `finish-${task.id}`), '');
  }

  hasStarted(task: TaskState): boolean {
    return fs.existsSync(path.join(this.h.repo.root, `started-${task.id}`));
  }

  async started(task: TaskState): Promise<void> {
    await vi.waitUntil(() => this.hasStarted(task), { timeout: WAIT_MS });
  }

  /** Two tasks: the first runs the stage, the second waits for its turn. */
  async twoTasks(): Promise<{ first: TaskState; second: TaskState; drives: [Promise<TaskState>, Promise<TaskState>] }> {
    const first = this.h.newTask('First');
    const second = this.h.newTask('Second');
    const firstDrive = this.h.drive(first.id);
    await this.started(first);
    const secondDrive = this.h.drive(second.id);

    const waitNote = turnWaitNote({ holder: first.id });
    await vi.waitUntil(() => this.h.task(second.id).note === waitNote, { timeout: WAIT_MS });

    return { first, second, drives: [firstDrive, secondDrive] };
  }
}

function onlyRun(task: TaskState): RunRecord {
  expect(task.runs).toHaveLength(1);

  return requiredValue(task.runs[0], 'run');
}

describe('TaskDriver exclusive stage', () => {
  it('runs the stage for one task at a time and names the holder to the one that waits', async () => {
    const stage = new ExclusiveStage();
    const { first, second, drives } = await stage.twoTasks();
    expect(stage.hasStarted(second)).toBe(false);

    stage.finish(first);
    await stage.started(second);
    expect(stage.h.task(second.id).note).toBeUndefined();
    stage.finish(second);
    const [firstDone, secondDone] = await Promise.all(drives);

    expect([firstDone.status, secondDone.status]).toEqual(['done', 'done']);
    expect(onlyRun(secondDone).startedAt >= requiredValue(onlyRun(firstDone).endedAt, 'end')).toBe(true);
    expect(fs.existsSync(stage.h.repo.paths.turnLockFile('ship'))).toBe(false);
  });

  it('frees the turn when its holder is stopped', async () => {
    const stage = new ExclusiveStage();
    const { first, second, drives } = await stage.twoTasks();
    stage.finish(second);

    stage.h.append(first.id, { type: 'stop', at: stage.h.at() });
    const [stopped, done] = await Promise.all(drives);

    expect(stopped).toMatchObject({ status: 'paused', note: 'stopped by user' });
    expect(done.status).toBe('done');
  });

  it('pauses a task that waits for its turn', async () => {
    const stage = new ExclusiveStage();
    const { first, second, drives } = await stage.twoTasks();

    stage.h.append(second.id, { type: 'pause', at: stage.h.at() });
    const paused = await drives[1];
    stage.finish(first);

    expect(paused).toMatchObject({ status: 'paused', stage: 'ship', note: 'paused by user', runs: [] });
    expect((await drives[0]).status).toBe('done');
  });

  it('drops a wait note that a killed driver left, and keeps the rest of the note', async () => {
    const stage = new ExclusiveStage();
    const task = stage.h.newTask();
    stage.h.store.save({ ...task, note: `chat failed: x\n${turnWaitNote({ holder: 'T-099' })}` });

    const drive = stage.h.drive(task.id);
    await stage.started(task);

    expect(stage.h.task(task.id).note).toBe('chat failed: x');
    stage.finish(task);
    expect((await drive).status).toBe('done');
  });
});
