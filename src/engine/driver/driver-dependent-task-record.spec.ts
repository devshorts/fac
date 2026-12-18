import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it as base, describe, expect } from 'vitest';

import { FactoryPaths } from '../../paths/factory-paths.js';
import { FileTaskStore } from '../../tasks/file-task-store.js';
import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { SettableClockEnv } from '../../testing/settable-clock-env.js';
import { DependentTaskRecord } from './driver-dependent-task-record.js';

/** One saved task and its record, over a real store in a temp dir. */
class RecordedTask {
  halted = false;
  readonly paths = new FactoryPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-dependent-record-')));
  readonly record: DependentTaskRecord;
  readonly store: FileTaskStore;

  constructor() {
    const env = new SettableClockEnv(new Date('2026-03-01T09:00:00.000Z'));
    this.store = new FileTaskStore(this.paths, env);
    const task = EngineFixtures.task({ id: this.store.allocateId() });
    this.store.init(task);

    this.record = new DependentTaskRecord(
      { store: this.store, paths: this.paths, env, halted: () => this.halted },
      task
    );
  }

  dispose(): void {
    fs.rmSync(this.paths.repoRoot, { recursive: true, force: true });
  }
}

const it = base.extend('recorded', ({ onTestFinished }) => {
  const recorded = new RecordedTask();

  onTestFinished(() => {
    recorded.dispose();
  });

  return recorded;
});

describe('DependentTaskRecord', () => {
  it('settles the wait on the task as on disk and goes on from the state written', ({ recorded }) => {
    const { record, store } = recorded;

    store.editDependencies(edit => {
      edit.setDependsOn(record.taskId, ['T-008']);
    });

    const settled = record.settleWait(task => ({ ...task, status: 'awaiting_tasks' }));

    expect(settled).toMatchObject({ status: 'awaiting_tasks', dependsOn: ['T-008'] });
    expect(record.state).toEqual(settled);
    expect(store.load(record.taskId)).toEqual(settled);
  });

  it('keeps its state and leaves the store alone once halted', ({ recorded }) => {
    const { record, store } = recorded;
    const before = record.state;
    recorded.halted = true;

    const settled = record.settleWait(() => {
      throw new Error('a halted record must not ask the store');
    });

    expect(settled).toBe(before);
    expect(record.state).toBe(before);
    expect(store.load(record.taskId)).toEqual(before);
  });
});
