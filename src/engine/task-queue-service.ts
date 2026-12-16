import type { TaskStore } from '../tasks/task-store.js';
import type { DriverStarter } from './detached-driver-starter.js';
import type { QueuedTaskView, TaskView } from './engine-contracts.js';

import { type SlotTask, tasksToStart } from '../queue/start-policy.js';
import {
  bottomRank,
  checkDependency,
  orderQueue,
  planMove,
  queueEntries,
  type QueueMove,
  type RankChange,
  requireKnownTask,
  requireNotCancelled,
  startedError,
  tasksById,
} from '../queue/task-queue.js';
import { childIdsByParent } from '../tasks/task-family.js';
import { type Hold, isQueued, type TaskState } from '../tasks/task-state.js';
import { patchUnderDriverLock } from './driver-lock-patch.js';

export interface TaskQueueServiceDeps {
  store: TaskStore;
  maxParallel: number;
  driverStarter: DriverStarter;
  viewOf: (task: TaskState, children: string[]) => TaskView;
}

type QueuePatch = (task: TaskState) => TaskState;

function withHold(task: TaskState, hold: Hold | undefined): TaskState {
  const { hold: _previous, ...rest } = task;

  return hold === undefined ? rest : { ...rest, hold };
}

/**
 * The only writer of queue fields (queueRank, dependsOn, hold). Each write takes the task's driver lock for its
 * read-modify-write, so it never races a driver, and touches only tasks that are still queued.
 */
export class TaskQueueService {
  constructor(private readonly deps: TaskQueueServiceDeps) {}

  addDependency(taskId: string, dependencyId: string): void {
    checkDependency(tasksById(this.knownTasks(taskId)), taskId, dependencyId);

    this.lockedPatch(taskId, task =>
      task.dependsOn.includes(dependencyId) ? task : { ...task, dependsOn: [...task.dependsOn, dependencyId] }
    );
  }

  /** Removes taskId from dependsOn of every queued task; returns the ids it patched. Skips locked or started tasks. */
  dropDependency(taskId: string): string[] {
    const dependents = this.deps.store.list().filter(task => isQueued(task) && task.dependsOn.includes(taskId));

    return dependents
      .filter(dependent =>
        this.patchIfQueued(dependent.id, task => ({ ...task, dependsOn: task.dependsOn.filter(id => id !== taskId) }))
      )
      .map(dependent => dependent.id);
  }

  move(taskId: string, move: QueueMove): void {
    const tasks = this.knownTasks(taskId);
    this.applyRankChanges(planMove(orderQueue(tasks), taskId, move), taskId);
  }

  queue(): QueuedTaskView[] {
    const tasks = this.deps.store.list();
    const children = childIdsByParent(tasks);

    return queueEntries(tasks).map(({ task, ...entry }) => ({
      ...entry,
      view: this.deps.viewOf(task, children.get(task.id) ?? []),
    }));
  }

  /** Throws a one-line FactoryError for the first id that names no task or a cancelled one. */
  requireDependencies(ids: readonly string[]): void {
    const byId = tasksById(this.deps.store.list());

    ids.forEach(id => {
      requireKnownTask(byId, id);
      requireNotCancelled(byId, id);
    });
  }

  /** Persists bottomRank().repairs and returns the new task's rank. */
  reserveBottomRank(): string {
    const { repairs, queueRank } = bottomRank(orderQueue(this.deps.store.list()));
    this.applyRankChanges(repairs);

    return queueRank;
  }

  setHold(taskId: string, hold: Hold | undefined): void {
    this.knownTasks(taskId);
    this.lockedPatch(taskId, task => withHold(task, hold));
  }

  startEligible(): string[] {
    const { maxParallel, driverStarter } = this.deps;
    const ids = tasksToStart({ tasks: this.slotTasks(), maxParallel });

    ids.forEach(id => {
      driverStarter.start(id);
    });

    return ids;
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

  /** One entry per task folder, because a driver on a newer build can save a state.yaml that list() skips. */
  private slotTasks(): SlotTask[] {
    const { store } = this.deps;
    const readable = tasksById(store.list());

    return store.taskIds().map(id => ({ task: readable.get(id), driverAlive: store.isDriverAlive(id) }));
  }
}
