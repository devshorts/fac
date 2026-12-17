import fs from 'node:fs';
import path from 'node:path';

import type { RuntimeEnv } from '../env/runtime-env.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { RunRecord, TaskState } from '../tasks/task-state.js';
import type { DependencyWaitDecision, TaskStore } from '../tasks/task-store.js';

export type NewRun = Omit<RunRecord, 'logPath' | 'runId' | 'startedAt'>;

export interface StartedRun {
  runId: string;
  /** Absolute run log path. */
  logPath: string;
}

export interface TaskRecordDeps {
  store: Pick<TaskStore, 'save'>;
  paths: FactoryPaths;
  env: RuntimeEnv;
  /** Once true, the record stops writing so an interrupted driver cannot overwrite the interrupt state. */
  halted: () => boolean;
}

/** The in-memory copy of one task that its driver, or brief update, works on; every change is saved immediately. */
export class TaskRecord {
  /** Whether an interrupt has stopped the driver; the record no longer saves and no new run may start. */
  get halted(): boolean {
    return this.deps.halted();
  }

  get state(): TaskState {
    return this.current;
  }

  get taskId(): string {
    return this.current.id;
  }

  constructor(
    private readonly deps: TaskRecordDeps,
    private current: TaskState
  ) {}

  /** Stamps endedAt and durationMs from one env.now() reading. durationMs = max(0, endedAt - startedAt). */
  endRun(runId: string, patch: Partial<RunRecord>): void {
    const ended = this.deps.env.now();
    const startedAt = this.current.runs.find(run => run.runId === runId)?.startedAt;
    this.updateRun(runId, { ...patch, endedAt: ended.toISOString(), ...durationSince(startedAt, ended) });
  }

  nowIso(): string {
    return this.deps.env.now().toISOString();
  }

  /** Appends a finished run of kind skipped; it has no log, so no file is created. Returns its runId. */
  recordSkip(input: { stage: string; reason: string }): string {
    const runId = this.deps.env.uuid();
    const at = this.nowIso();

    const record: RunRecord = {
      runId,
      stage: input.stage,
      kind: 'skipped',
      startedAt: at,
      endedAt: at,
      durationMs: 0,
      skipReason: input.reason,
    };

    this.update(task => ({ ...task, runs: [...task.runs, record] }));

    return runId;
  }

  replace(next: TaskState): TaskState {
    if (this.deps.halted()) {
      return this.current;
    }
    this.current = this.deps.store.save(next);

    return this.current;
  }

  /** Applies the decision to the task as on disk and goes on from the state the store wrote. */
  settleWait(store: Pick<TaskStore, 'settleDependencyWait'>, decide: DependencyWaitDecision): TaskState {
    if (this.deps.halted()) {
      return this.current;
    }
    this.current = store.settleDependencyWait(this.taskId, decide);

    return this.current;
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

    this.update(task => ({ ...task, runs: [...task.runs, record] }));

    return { runId, logPath };
  }

  update(change: (task: TaskState) => TaskState): TaskState {
    return this.replace({ ...change(this.current), updatedAt: this.nowIso() });
  }

  updateRun(runId: string, patch: Partial<RunRecord>): void {
    this.update(task => ({
      ...task,
      runs: task.runs.map(run => (run.runId === runId ? { ...run, ...patch } : run)),
    }));
  }
}

function durationSince(startedAt: string | undefined, ended: Date): Pick<RunRecord, 'durationMs'> {
  const started = startedAt === undefined ? Number.NaN : Date.parse(startedAt);
  if (!Number.isFinite(started)) {
    return {};
  }

  return { durationMs: Math.max(0, ended.getTime() - started) };
}
