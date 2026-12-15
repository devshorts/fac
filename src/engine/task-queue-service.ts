import { tasksToStart } from '../queue/start-policy.js';
import {
  bottomRank,
  checkDependency,
  orderQueue,
  planMove,
  requireKnownTask,
  waitsFor,
  type QueueMove,
  type RankChange,
} from '../queue/task-queue.js';
import { isQueued, type Hold, type TaskState } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';
import type { DriverStarter } from './detached-driver-starter.js';
import type { QueuedTaskView, TaskView } from './engine-contracts.js';
import { FactoryError } from './errors.js';

export interface TaskQueueServiceDeps {
  store: TaskStore;
  maxParallel: number;
  driverStarter: DriverStarter;
  viewOf: (task: TaskState) => TaskView;
}

type QueuePatch = (task: TaskState) => TaskState;

function startedError(taskId: string): FactoryError {
  return new FactoryError(`${taskId} has started; only queued tasks can change.`);
}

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

  queue(): QueuedTaskView[] {
    const tasks = this.deps.store.list();
    const byId = new Map(tasks.map((task) => [task.id, task]));
    return orderQueue(tasks).map((task, index) => ({
      position: index + 1,
      view: this.deps.viewOf(task),
      waitsFor: waitsFor(task, byId),
      ...(task.hold === undefined ? {} : { hold: task.hold }),
    }));
  }

  move(taskId: string, move: QueueMove): void {
    const tasks = this.knownTasks(taskId);
    this.applyRankChanges(planMove(orderQueue(tasks), taskId, move), taskId);
  }

  addDependency(taskId: string, dependencyId: string): void {
    checkDependency(this.byId(this.knownTasks(taskId)), taskId, dependencyId);
    this.lockedPatch(taskId, (task) =>
      task.dependsOn.includes(dependencyId) ? task : { ...task, dependsOn: [...task.dependsOn, dependencyId] },
    );
  }

  setHold(taskId: string, hold: Hold | undefined): void {
    this.knownTasks(taskId);
    this.lockedPatch(taskId, (task) => withHold(task, hold));
  }

  /** Persists bottomRank().repairs and returns the new task's rank. */
  reserveBottomRank(): string {
    const { repairs, queueRank } = bottomRank(orderQueue(this.deps.store.list()));
    this.applyRankChanges(repairs);
    return queueRank;
  }

  startEligible(): string[] {
    const { store, maxParallel, driverStarter } = this.deps;
    const tasks = store.list().map((task) => ({ task, driverAlive: store.isDriverAlive(task.id) }));
    const ids = tasksToStart({ tasks, maxParallel });
    ids.forEach((id) => driverStarter.start(id));
    return ids;
  }

  private knownTasks(taskId: string): TaskState[] {
    const tasks = this.deps.store.list();
    requireKnownTask(this.byId(tasks), taskId);
    return tasks;
  }

  private byId(tasks: readonly TaskState[]): Map<string, TaskState> {
    return new Map(tasks.map((task) => [task.id, task]));
  }

  /** Locks in ascending id order. A repair target that started or is locked has left the queue, so it is skipped. */
  private applyRankChanges(changes: readonly RankChange[], primaryId?: string): void {
    const sorted = changes.toSorted((a, b) => (a.taskId < b.taskId ? -1 : 1));
    for (const change of sorted) {
      const saved = this.patchIfQueued(change.taskId, (task) => ({ ...task, queueRank: change.queueRank }));
      if (!saved && change.taskId === primaryId) throw startedError(change.taskId);
    }
  }

  private lockedPatch(taskId: string, patch: QueuePatch): void {
    if (!this.patchIfQueued(taskId, patch)) throw startedError(taskId);
  }

  /** False when a driver holds the lock or the task is no longer queued. */
  private patchIfQueued(taskId: string, patch: QueuePatch): boolean {
    const { store } = this.deps;
    const lock = store.acquireLock(taskId);
    if (lock === undefined) return false;
    try {
      const task = store.load(taskId);
      if (!isQueued(task)) return false;
      store.save(patch(task));
      return true;
    } finally {
      lock.release();
    }
  }
}
