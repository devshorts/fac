import type { Workflow } from '../../../config/schema.js';
import type { RuntimeEnv } from '../../../env/runtime-env.js';
import type { TaskStore } from '../../../tasks/task-store.js';
import type { DriverStarter } from '../../driver/detached-driver-starter.js';
import type { QueuedTaskView, TaskView } from '../../engine-contracts.js';

import { waitsForSlot } from '../../../queue/slot-wait.js';
import { StageHolds } from '../../../queue/stage-holds.js';
import { type SlotTask, tasksToStart } from '../../../queue/start-policy.js';
import {
  bottomRank,
  checkDependency,
  isWaitingInQueue,
  orderQueue,
  planMove,
  queueEntries,
  type QueueMove,
  type RankChange,
  ranksAt,
  requireCanFinish,
  requireKnownTask,
  requireOpen,
  startedError,
  tasksById,
} from '../../../queue/task-queue.js';
import { type Hold, isOpen, isQueued, type TaskState } from '../../../tasks/task-state.js';
import { hasPublishedBranch } from '../../driver/branches/published-branch.js';
import { patchUnderDriverLock } from '../../driver/driver-lock-patch.js';
import { FactoryError } from '../../errors.js';
import { startBrainstorm, withoutBrainstorm } from '../../transitions/brainstorm-hold.js';
import { isPastDependencyWait, willWaitForDependencies } from './dependency-wait.js';

export interface TaskQueueServiceDeps {
  store: TaskStore;
  maxParallel: number;
  env: RuntimeEnv;
  driverStarter: DriverStarter;
  /** Builds the views of tasks whose links are looked up among `tasks`. */
  viewsAmong: (tasks: readonly TaskState[]) => (task: TaskState) => TaskView;
  /** The workflow the task runs under; see configForTask. */
  workflowOf: (task: Pick<TaskState, 'kind'>) => Workflow;
}

type QueuePatch = (task: TaskState) => TaskState;

function withoutDependencies(task: TaskState, dependencyIds: readonly string[]): string[] {
  return task.dependsOn.filter(id => !dependencyIds.includes(id));
}

function withHold(task: TaskState, hold: Hold | undefined): TaskState {
  const { hold: _previous, ...rest } = task;

  return hold === undefined ? rest : { ...rest, hold };
}

/**
 * The only writer of queue fields (queueRank, dependsOn, hold), and of the brainstorm mode of a queued task. A rank, hold
 * or mode write takes the task's driver lock for
 * its read-modify-write, so it never races a driver, and touches only tasks that are still queued. A dependency write
 * goes through TaskStore.editDependencies, which checks and writes under one lock for all tasks, and may touch any
 * open task.
 */
export class TaskQueueService {
  constructor(private readonly deps: TaskQueueServiceDeps) {}

  /**
   * Allowed on every open task until the last stage that waits for dependencies begins; after that its work may have
   * landed. Where no stage waits, a task that has started keeps going.
   */
  addDependency(taskId: string, dependencyId: string): void {
    this.deps.store.editDependencies(edit => {
      const byId = tasksById(edit.tasks);
      const task = requireKnownTask(byId, taskId);
      requireOpen(task);
      checkDependency(byId, taskId, dependencyId);

      if (task.dependsOn.includes(dependencyId)) {
        return;
      }
      if (isPastDependencyWait(this.deps.workflowOf(task), task)) {
        throw new FactoryError(
          `${taskId} is past the stage that waits for dependencies; it can no longer wait for ${dependencyId}.`
        );
      }

      edit.setDependsOn(taskId, [...task.dependsOn, dependencyId]);
    });
  }

  /**
   * Removes taskIds from dependsOn of their dependents and returns the ids it patched. open: every dependent that is not
   * done, cancelled or split; queued: only queued dependents without a live driver.
   */
  dropDependencies(taskIds: readonly string[], dependents: 'open' | 'queued'): string[] {
    const isTarget = (task: TaskState): boolean => (dependents === 'open' ? isOpen(task) : this.isWaitingInQueue(task));

    return this.deps.store.editDependencies(edit => {
      const targets = edit.tasks.filter(task => task.dependsOn.some(id => taskIds.includes(id)) && isTarget(task));

      targets.forEach(task => {
        edit.setDependsOn(task.id, withoutDependencies(task, taskIds));
      });

      return targets.map(task => task.id);
    });
  }

  /**
   * Whether a StageHold keeps the resting task out of its stage. False for a deleted task, one with a live driver and
   * one that may start.
   */
  isHeldAtStage(taskId: string): boolean {
    const tasks = this.deps.store.list();
    const task = tasksById(tasks).get(taskId);

    return task !== undefined && this.restsAtHold(task) && this.stageHoldsAmong(tasks).holdOf(task) !== undefined;
  }

  /** Whether a StageHold made the task rest and no driver has taken it since, even when that hold has ended. */
  isRestingAtHold(taskId: string): boolean {
    const task = tasksById(this.deps.store.list()).get(taskId);

    return task !== undefined && this.restsAtHold(task);
  }

  move(taskId: string, move: QueueMove): void {
    const tasks = this.knownTasks(taskId);
    this.applyRankChanges(planMove(orderQueue(tasks), taskId, move), taskId);
  }

  queue(): QueuedTaskView[] {
    const tasks = this.deps.store.list();
    const viewOf = this.deps.viewsAmong(tasks);

    return queueEntries(tasks).map(({ task, ...entry }) => ({ ...entry, view: viewOf(task) }));
  }

  /** Allowed on every open task. dependencyId may name a cancelled task or none at all. */
  removeDependency(taskId: string, dependencyId: string): void {
    this.deps.store.editDependencies(edit => {
      const task = requireKnownTask(tasksById(edit.tasks), taskId);
      requireOpen(task);
      if (!task.dependsOn.includes(dependencyId)) {
        throw new FactoryError(`${taskId} does not wait for ${dependencyId}.`);
      }

      edit.setDependsOn(taskId, withoutDependencies(task, [dependencyId]));
    });
  }

  /** Puts the replacements in the place of taskId in dependsOn of every open dependent. */
  replaceDependency(taskId: string, replacements: readonly string[]): void {
    this.deps.store.editDependencies(edit => {
      const dependents = edit.tasks.filter(task => isOpen(task) && task.dependsOn.includes(taskId));

      dependents.forEach(task => {
        const dependsOn = task.dependsOn.flatMap(id => (id === taskId ? replacements : [id]));
        edit.setDependsOn(task.id, [...new Set(dependsOn)]);
      });
    });
  }

  /** Throws a one-line FactoryError for the first id that names no task, or a cancelled or split one. */
  requireDependencies(ids: readonly string[]): void {
    const byId = tasksById(this.deps.store.list());

    ids.forEach(id => {
      requireKnownTask(byId, id);
      requireCanFinish(byId, id);
    });
  }

  /** Persists bottomRank().repairs and returns the new task's rank. */
  reserveBottomRank(): string {
    const { repairs, queueRank } = bottomRank(orderQueue(this.deps.store.list()));
    this.applyRankChanges(repairs);

    return queueRank;
  }

  /** Persists ranksAt().repairs and returns the ranks of the new tasks, highest place first. */
  reserveRanksAt(place: { rank: string | undefined; count: number }): string[] {
    const { repairs, queueRanks } = ranksAt(orderQueue(this.deps.store.list()), place);
    this.applyRankChanges(repairs);

    return queueRanks;
  }

  /** Writes the mode of a task that is still queued; false when it has left the queue or its driver lock is held. */
  setBrainstorm(taskId: string, on: boolean): boolean {
    return this.patchIfQueued(taskId, task => {
      if (!on) {
        return withoutBrainstorm(task);
      }

      return task.brainstorm === undefined ? startBrainstorm(task) : task;
    });
  }

  setHold(taskId: string, hold: Hold | undefined): void {
    this.knownTasks(taskId);
    this.lockedPatch(taskId, task => withHold(task, hold));
  }

  stageHoldsAmong(tasks: readonly TaskState[]): StageHolds {
    const { store, workflowOf, env } = this.deps;

    return StageHolds.forStore({ tasks, store, workflowOf, env });
  }

  /** Ids of the started open tasks that depend on taskId and have a stage ahead that waits for it, in id order. */
  startedWaiters(taskId: string): string[] {
    return this.deps.store
      .list()
      .filter(
        task =>
          task.dependsOn.includes(taskId) &&
          isOpen(task) &&
          !this.isWaitingInQueue(task) &&
          willWaitForDependencies(this.deps.workflowOf(task), task)
      )
      .map(task => task.id);
  }

  startEligible(): string[] {
    const { maxParallel, driverStarter, workflowOf } = this.deps;
    const tasks = this.slotTasks();
    const holds = this.stageHoldsAmong(tasks.flatMap(({ task }) => task ?? []));

    const ids = tasksToStart({
      tasks,
      maxParallel,
      holdOf: task => holds.holdOf(task),
      isPublished: task => hasPublishedBranch(workflowOf(task), task),
    });

    ids.forEach(id => {
      driverStarter.start(id, 'if-slot-free');
    });

    return ids;
  }

  /** waitsForSlot of the task's unread events. */
  waitsForSlot(task: TaskState): boolean {
    return isOpen(task) && waitsForSlot(task, this.deps.store.readInbox(task.id, task.inboxCursor).events);
  }

  /** Locks in ascending id order. A repair target that started or is locked has left the queue, so it is skipped. */
  private applyRankChanges(changes: readonly RankChange[], primaryId?: string): void {
    const sorted = changes.toSorted((a, b) => (a.taskId < b.taskId ? -1 : 1));

    for (const change of sorted) {
      const saved = this.patchIfQueued(change.taskId, task => ({ ...task, queueRank: change.queueRank }));
      if (!saved && change.taskId === primaryId) {
        throw startedError(change.taskId);
      }
    }
  }

  private isWaitingInQueue(task: TaskState): boolean {
    return isWaitingInQueue({ task, driverAlive: this.deps.store.isDriverAlive(task.id) });
  }

  private knownTasks(taskId: string): TaskState[] {
    const tasks = this.deps.store.list();
    requireKnownTask(tasksById(tasks), taskId);

    return tasks;
  }

  private lockedPatch(taskId: string, patch: QueuePatch): void {
    if (!this.patchIfQueued(taskId, patch)) {
      throw startedError(taskId);
    }
  }

  /** False when a driver holds the lock or the task is no longer queued. */
  private patchIfQueued(taskId: string, patch: QueuePatch): boolean {
    return patchUnderDriverLock(this.deps.store, taskId, task => (isQueued(task) ? patch(task) : undefined));
  }

  private restsAtHold(task: TaskState): boolean {
    return task.status === 'awaiting_tasks' && task.heldSince !== undefined && !this.deps.store.isDriverAlive(task.id);
  }

  /** One entry per task folder, because a driver on a newer build can save a state.yaml that list() skips. */
  private slotTasks(): SlotTask[] {
    const { store } = this.deps;
    const readable = tasksById(store.list());

    return store.taskIds().map(id => {
      const task = readable.get(id);

      return {
        task,
        driverAlive: store.isDriverAlive(id),
        briefUpdating: store.isBriefUpdateRunning(id),
        waitsForSlot: task !== undefined && this.waitsForSlot(task),
      };
    });
  }
}
