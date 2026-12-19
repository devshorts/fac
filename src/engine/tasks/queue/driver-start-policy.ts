import type { RuntimeEnv } from '../../../env/runtime-env.js';
import type { TaskStore } from '../../../tasks/task-store.js';
import type { DriverStarter } from '../../driver/detached-driver-starter.js';
import type { ForceRunOptions, StartOutcome } from '../../engine-contracts.js';
import type { TaskQueueService } from './task-queue-service.js';

import { stageHoldSubject } from '../../../queue/stage-holds.js';
import { tasksById, waitsFor } from '../../../queue/task-queue.js';
import { type InboxEvent, RESUMABLE_STATUSES, type TaskState } from '../../../tasks/task-state.js';
import { FactoryError } from '../../errors.js';
import { openDependencyProblem } from './dependency-wait.js';

export interface DriverStartPolicyDeps {
  store: TaskStore;
  queue: TaskQueueService;
  /** The clock for the `at` of the resume events it writes. */
  env: RuntimeEnv;
  driverStarter: DriverStarter;
}

/** Starts a task's driver at once, or in its turn under maxParallel. */
export class DriverStartPolicy {
  constructor(private readonly deps: DriverStartPolicyDeps) {}

  ensureDriver(taskId: string): void {
    if (!this.deps.store.isDriverAlive(taskId)) {
      this.deps.driverStarter.start(taskId, 'at-once');
    }
  }

  /** The start of forceRun after its status check. */
  forceRun(task: TaskState, options: ForceRunOptions): void {
    if (this.deps.store.isDriverAlive(task.id)) {
      throw new FactoryError(`${task.id} is already running.`);
    }
    const waitsForSlot = this.deps.queue.waitsForSlot(task);
    if (task.status === 'awaiting_gate' && !waitsForSlot) {
      throw new FactoryError(
        `${task.id} waits at the "${task.stage}" gate for you; run \`fac approve ${task.id}\` or \`fac reply ${task.id}\` first.`
      );
    }
    this.requireNoDependencyProblem(task, options.ignoreDependencies ?? false);
    this.requireNoStageHold(task);

    if (RESUMABLE_STATUSES.has(task.status) && !waitsForSlot) {
      this.deps.store.appendInbox(task.id, { type: 'resume', at: this.nowIso() });
    }
    this.ensureDriver(task.id);
  }

  /** Releases the hold of a queued task, which keeps its place. */
  releaseInTurn({ id, hold }: TaskState): StartOutcome {
    if (hold !== undefined) {
      this.deps.queue.setHold(id, undefined);
    }

    return this.startInTurn(id);
  }

  requireNoDependencyProblem(task: TaskState, ignoreDependencies: boolean): void {
    const openDependencies = waitsFor(task, tasksById(this.deps.store.list()));
    const problem = openDependencyProblem({ task, openDependencies, ignoreDependencies });
    if (problem !== undefined) {
      throw new FactoryError(problem);
    }
  }

  requireNoStageHold(task: TaskState): void {
    if (task.status !== 'awaiting_tasks') {
      return;
    }
    const hold = this.deps.queue.stageHoldsAmong(this.deps.store.list()).holdOf(task);
    if (hold !== undefined) {
      throw new FactoryError(`${task.id} waits for ${stageHoldSubject(hold, task.stage)}; it goes on by itself.`);
    }
  }

  /** The driver applies the event the task waits with, and then ignores a second one and its text. */
  requireNotWaiting(task: TaskState): void {
    if (this.deps.queue.waitsForSlot(task)) {
      throw new FactoryError(
        `${task.id} was already answered or resumed and waits for a free slot; it goes on by itself. ` +
          `Run \`fac force-run ${task.id}\` to start it now.`
      );
    }
  }

  /** Marks the task as waiting for a slot, unless it waits already. */
  resumeInTurn(task: TaskState, text?: string): StartOutcome {
    return this.deps.queue.waitsForSlot(task)
      ? this.startInTurn(task.id)
      : this.sendInTurn(task.id, { type: 'resume', text, at: this.nowIso() });
  }

  /** Sends an event that lets a resting task go on, once a slot is free. */
  sendInTurn(taskId: string, event: InboxEvent): StartOutcome {
    this.deps.store.appendInbox(taskId, event);

    return this.startInTurn(taskId);
  }

  /** Starts a driver that reads the task's events. One that waits for a slot starts only in its turn. */
  startDriverFor(taskId: string): void {
    if (this.deps.queue.waitsForSlot(this.deps.store.load(taskId))) {
      this.deps.queue.startEligible();
    } else {
      this.ensureDriver(taskId);
    }
  }

  startInTurn(taskId: string): StartOutcome {
    return this.deps.queue.startEligible().includes(taskId) || this.deps.store.isDriverAlive(taskId)
      ? 'started'
      : 'waits';
  }

  private nowIso(): string {
    return this.deps.env.now().toISOString();
  }
}
