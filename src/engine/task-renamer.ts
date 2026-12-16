import type { RuntimeEnv } from '../env/runtime-env.js';
import type { TimerScheduler } from '../env/timer-scheduler.js';
import type { PullRequestService } from '../github/pull-request-service.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { TaskState } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';
import type { RenameReport } from './engine-contracts.js';

import { briefHeading, TASK_BRIEF_FILE } from '../tasks/task-brief.js';
import { latestTitle, requireTaskTitle } from '../tasks/task-title.js';
import { patchUnderDriverLock } from './driver-lock-patch.js';
import { waitForDriver } from './driver-wait.js';
import { errorMessage, FactoryError } from './errors.js';

/** How long rename waits for a live driver to save the title, in milliseconds. A base fetch can block one for 30 s. */
const RENAME_DRIVER_WAIT_MS = 60_000;

export interface TaskRenamerDeps {
  paths: FactoryPaths;
  store: TaskStore;
  pullRequests: PullRequestService;
  env: RuntimeEnv;
  timers: TimerScheduler;
  /** Starts a driver unless one is alive. */
  ensureDriver: (taskId: string) => void;
}

/**
 * Changes a task's title in any status. The newest rename event in the inbox is the title the task should have: a live
 * driver saves it, and without one the renamer saves it under the driver lock, so a queued task is not started.
 */
export class TaskRenamer {
  constructor(private readonly deps: TaskRenamerDeps) {}

  async rename(taskId: string, rawTitle: string): Promise<RenameReport> {
    const title = requireTaskTitle(rawTitle, `fac rename ${taskId} "Add dark mode"`);
    const task = this.deps.store.load(taskId);

    this.requestTitle(task, title);
    await this.waitUntilSaved(taskId);
    const pullRequest = await this.renamePullRequest(task);

    return { taskId, title, ...(pullRequest === undefined ? {} : { pullRequest }) };
  }

  private isSaved(taskId: string): boolean {
    const task = this.deps.store.load(taskId);

    return task.title === this.requestedTitle(task);
  }

  private async renamePullRequest(task: TaskState): Promise<RenameReport['pullRequest']> {
    const { pullRequests, paths } = this.deps;
    const cwd = paths.repoRoot;
    let number: number | undefined;

    try {
      const pullRequest = await pullRequests.find({ branch: task.branch, cwd });
      if (pullRequest?.state !== 'OPEN') {
        return undefined;
      }

      number = pullRequest.number;
      await pullRequests.setTitle({ number, title: this.requestedTitle(task), cwd });

      return { number, outcome: 'renamed' };
    } catch (error) {
      return { number, outcome: 'failed', reason: errorMessage(error) };
    }
  }

  private requestedTitle(task: Pick<TaskState, 'id' | 'title'>): string {
    return latestTitle(task.title, this.deps.store.readInbox(task.id, 0).events);
  }

  /** Edits the brief before it appends the event, so a rerun after a crash between the two still does both. */
  private requestTitle(task: TaskState, title: string): void {
    const { store, env } = this.deps;
    const previous = this.requestedTitle(task);
    if (previous === title) {
      return;
    }

    store.replaceFirstLine(task.id, TASK_BRIEF_FILE, { from: briefHeading(previous), to: briefHeading(title) });
    store.appendInbox(task.id, { type: 'rename', title, at: env.now().toISOString() });
  }

  /** False when a driver holds the lock. The inbox cursor stays, so a later driver still reads every event. */
  private saveUnderLock(taskId: string): boolean {
    const { store, env } = this.deps;

    const saved = patchUnderDriverLock(store, taskId, task => ({
      ...task,
      title: this.requestedTitle(task),
      updatedAt: env.now().toISOString(),
    }));

    if (saved) {
      this.startMissedDriver(taskId);
    }

    return saved;
  }

  /** A command that sent an event while the renamer held the lock took it for a live driver and started none. */
  private startMissedDriver(taskId: string): void {
    const { store, ensureDriver } = this.deps;
    const unread = store.readInbox(taskId, store.load(taskId).inboxCursor).events;

    if (unread.some(event => event.type !== 'rename')) {
      ensureDriver(taskId);
    }
  }

  private waitUntilSaved(taskId: string): Promise<void> {
    return waitForDriver(this.deps, {
      until: () => this.isSaved(taskId) || this.saveUnderLock(taskId),
      timeoutMs: RENAME_DRIVER_WAIT_MS,
      timeoutError: () =>
        new FactoryError(
          `The driver of ${taskId} has not applied the new title within ${RENAME_DRIVER_WAIT_MS / 1000} s; ` +
            'run the same fac rename again.'
        ),
    });
  }
}
