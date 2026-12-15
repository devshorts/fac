import fs from 'node:fs';
import path from 'node:path';

import type { RuntimeEnv } from '../env/runtime-env.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { RunRecord, TaskState } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';

export type NewRun = Omit<RunRecord, 'runId' | 'startedAt' | 'logPath'>;

export interface StartedRun {
  runId: string;
  /** Absolute run log path. */
  logPath: string;
}

export interface TaskRecordDeps {
  store: TaskStore;
  paths: FactoryPaths;
  env: RuntimeEnv;
  /** Once true, the record stops writing so an interrupted driver cannot overwrite the interrupt state. */
  halted: () => boolean;
}

/** The driver's in-memory copy of one task; every change is saved immediately. */
export class TaskRecord {
  constructor(
    private readonly deps: TaskRecordDeps,
    private current: TaskState,
  ) {}

  get state(): TaskState {
    return this.current;
  }

  get taskId(): string {
    return this.current.id;
  }

  replace(next: TaskState): TaskState {
    if (this.deps.halted()) {
      return this.current;
    }
    this.current = next;
    this.deps.store.save(next);
    return next;
  }

  update(change: (task: TaskState) => TaskState): TaskState {
    return this.replace({ ...change(this.current), updatedAt: this.nowIso() });
  }

  nowIso(): string {
    return this.deps.env.now().toISOString();
  }

  startRun(run: NewRun): StartedRun {
    const runId = this.deps.env.uuid();
    const logPath = this.deps.paths.runLogFile(this.taskId, runId);
    fs.mkdirSync(path.dirname(logPath), { recursive: true });

    const record: RunRecord = {
      ...run,
      runId,
      startedAt: this.nowIso(),
      logPath: path.relative(this.deps.paths.taskDir(this.taskId), logPath),
    };
    this.update((task) => ({ ...task, runs: [...task.runs, record] }));
    return { runId, logPath };
  }

  updateRun(runId: string, patch: Partial<RunRecord>): void {
    this.update((task) => ({
      ...task,
      runs: task.runs.map((run) => (run.runId === runId ? { ...run, ...patch } : run)),
    }));
  }

  endRun(runId: string, patch: Partial<RunRecord>): void {
    this.updateRun(runId, { ...patch, endedAt: this.nowIso() });
  }
}
