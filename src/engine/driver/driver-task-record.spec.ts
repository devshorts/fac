import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { RunRecord } from '../../tasks/task-state.js';

import { FactoryPaths } from '../../paths/factory-paths.js';
import { FileTaskStore } from '../../tasks/file-task-store.js';
import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { SettableClockEnv } from '../../testing/settable-clock-env.js';
import { TaskRecord } from './driver-task-record.js';

describe('TaskRecord', () => {
  let paths: FactoryPaths;
  let env: SettableClockEnv;
  let store: FileTaskStore;
  let record: TaskRecord;

  beforeEach(() => {
    paths = new FactoryPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-record-')));
    env = new SettableClockEnv(new Date('2026-03-01T09:00:00.000Z'));
    store = new FileTaskStore(paths, env);
    const task = EngineFixtures.task({ id: store.allocateId() });
    store.init(task);
    record = new TaskRecord({ store, paths, env, halted: () => false }, task);
  });

  afterEach(() => {
    fs.rmSync(paths.repoRoot, { recursive: true, force: true });
  });

  function savedRun(runId: string): RunRecord | undefined {
    return store.load(record.taskId).runs.find(run => run.runId === runId);
  }

  it('stamps durationMs from the same clock reading as endedAt', () => {
    env.setNow(new Date('2026-03-01T10:00:00.000Z'));
    const { runId } = record.startRun({ stage: 'plan', kind: 'persona' });
    env.setNow(new Date('2026-03-01T10:04:12.345Z'));

    record.endRun(runId, { exitCode: 0 });

    const run = savedRun(runId);
    expect(run?.durationMs).toBe(252_345);
    expect(run?.durationMs).toBe(Date.parse(run?.endedAt ?? '') - Date.parse(run?.startedAt ?? ''));
  });

  it('clamps durationMs at 0 when the clock steps backwards', () => {
    env.setNow(new Date('2026-03-01T10:05:00.000Z'));
    const { runId } = record.startRun({ stage: 'plan', kind: 'persona' });
    env.setNow(new Date('2026-03-01T10:00:00.000Z'));

    record.endRun(runId, { exitCode: 0 });

    expect(savedRun(runId)?.durationMs).toBe(0);
  });

  it('takes over a dependency written since its last save', () => {
    store.editDependencies(edit => {
      edit.setDependsOn(record.taskId, ['T-008']);
    });

    const returned = record.update(task => ({ ...task, note: 'working' }));

    expect(returned).toMatchObject({ note: 'working', dependsOn: ['T-008'] });
    expect(record.state).toEqual(returned);
    expect(store.load(record.taskId)).toEqual(returned);
  });

  it('records a skip as a finished run without a log file', () => {
    env.setNow(new Date('2026-03-01T10:00:00.000Z'));

    const runId = record.recordSkip({ stage: 'plan', reason: 'size small is not in [medium, large]' });

    expect(savedRun(runId)).toEqual({
      runId,
      stage: 'plan',
      kind: 'skipped',
      startedAt: '2026-03-01T10:00:00.000Z',
      endedAt: '2026-03-01T10:00:00.000Z',
      durationMs: 0,
      skipReason: 'size small is not in [medium, large]',
    });

    expect(fs.existsSync(paths.runLogFile(record.taskId, runId))).toBe(false);
  });
});
