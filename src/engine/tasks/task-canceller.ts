import fs from 'node:fs';

import type { FactoryConfig } from '../../config/schema.js';
import type { RuntimeEnv } from '../../env/runtime-env.js';
import type { TimerScheduler } from '../../env/timer-scheduler.js';
import type { GitService } from '../../git/git-service.js';
import type { PullRequest, PullRequestService } from '../../github/pull-request-service.js';
import type { FactoryPaths } from '../../paths/factory-paths.js';
import type { TaskStore } from '../../tasks/task-store.js';
import type { CancelInput, CancelPreview, CancelReport, CancelStep, CancelStepResult } from '../engine-contracts.js';
import type { TaskQueueService } from './queue/task-queue-service.js';

import { TASK_REMOTE } from '../../git/task-remote.js';
import { holdOf, type InboxEvent, type TaskState } from '../../tasks/task-state.js';
import { waitForDriver } from '../driver/driver-wait.js';
import { errorMessage, FactoryError } from '../errors.js';
import { applyInboxEvent } from '../transitions/transitions.js';
import { configForTask } from '../workflow/task-workflow.js';
import { removeDependencyCommandLine } from './queue/dependency-wait.js';

/** How long cancel waits for a live driver to apply the cancel and exit, in milliseconds. */
export const CANCEL_DRIVER_WAIT_MS = 30_000;
const DEFAULT_CLOSE_REASON = 'no longer wanted';

type CancelEvent = Extract<InboxEvent, { type: 'cancel' }>;

export interface TaskCancellerDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  store: TaskStore;
  git: GitService;
  pullRequests: PullRequestService;
  env: RuntimeEnv;
  timers: TimerScheduler;
  queue: Pick<TaskQueueService, 'dropDependencies' | 'startedWaiters' | 'startEligible'>;
}

function done(step: CancelStep, detail: string): CancelStepResult {
  return { step, outcome: 'done', detail };
}

function skipped(step: CancelStep, detail: string): CancelStepResult {
  return { step, outcome: 'skipped', detail };
}

function stillWaitsText(waiterId: string, taskId: string): string {
  return `${waiterId} still waits for it; run \`${removeDependencyCommandLine(waiterId, taskId)}\` to let it continue`;
}

/**
 * Ends a task the user no longer wants. A live driver or brief update hears the cancel through the inbox and stops; the
 * canceller then takes the driver lock to write the status, so a dying driver can never overwrite it. Every later step
 * checks whether its work is already done, so a rerun repeats only what did not finish.
 */
export class TaskCanceller {
  constructor(private readonly deps: TaskCancellerDeps) {}

  async cancel(taskId: string, input: CancelInput): Promise<CancelReport> {
    const task = this.requireCancellable(taskId);
    const event = task.status === 'cancelled' ? undefined : this.appendCancel(taskId, input);
    const driver = await this.stopDriver(taskId);
    const status = this.markCancelled(taskId, event);

    const steps = [
      driver,
      status,
      await this.attempt('queue', () => this.dropFromQueue(taskId)),
      await this.attempt('worktree', () => this.removeWorktree(task)),
      await this.attempt('branch', () => this.deleteBranch(task)),
      await this.attempt('pull-request', () => this.closePullRequest(task, input.reason)),
      await this.attempt('remote-branch', () => this.deleteRemoteBranch(task)),
    ];

    return { taskId, steps, failed: steps.some(step => step.outcome === 'failed') };
  }

  async preview(taskId: string): Promise<CancelPreview> {
    const task = this.requireCancellable(taskId);
    const pullRequest = await this.findPullRequest(task).catch(() => undefined);
    const open = pullRequest?.state === 'OPEN' ? pullRequest.number : undefined;

    return {
      taskId,
      worktree: fs.existsSync(this.deps.paths.absolute(task.worktree)),
      branch: this.deps.git.branchExists(this.deps.paths.repoRoot, task.branch),
      ...(open === undefined ? {} : { pullRequest: open }),
    };
  }

  private appendCancel(taskId: string, input: CancelInput): CancelEvent {
    const event: CancelEvent = {
      type: 'cancel',
      at: this.deps.env.now().toISOString(),
      ...holdOf(input.source, input.reason),
    };

    this.deps.store.appendInbox(taskId, event);

    return event;
  }

  private applyCancel(task: TaskState, event: CancelEvent): TaskState {
    const { workflow } = configForTask(this.deps.config, task);

    return applyInboxEvent({ task, workflow, event, now: this.deps.env.now().toISOString() }).task;
  }

  /** A failed step is reported, not thrown, so the steps after it still run. */
  private async attempt(
    step: CancelStep,
    run: () => CancelStepResult | Promise<CancelStepResult>
  ): Promise<CancelStepResult> {
    try {
      return await run();
    } catch (error) {
      return { step, outcome: 'failed', detail: errorMessage(error) };
    }
  }

  private async closePullRequest(task: TaskState, reason: string | undefined): Promise<CancelStepResult> {
    const { pullRequests, paths } = this.deps;
    const pullRequest = await this.findPullRequest(task);
    if (pullRequest === undefined) {
      return skipped('pull-request', 'no PR found');
    }
    const { number, state } = pullRequest;
    if (state !== 'OPEN') {
      return skipped('pull-request', `PR #${number} is already ${state.toLowerCase()}`);
    }
    const comment = `Cancelled in fac: ${reason?.trim() || DEFAULT_CLOSE_REASON}`;
    await pullRequests.close({ number, comment, cwd: paths.repoRoot });

    return done('pull-request', `closed PR #${number}`);
  }

  private deleteBranch(task: TaskState): CancelStepResult {
    const { git, paths } = this.deps;
    if (!git.branchExists(paths.repoRoot, task.branch)) {
      return skipped('branch', 'no local branch');
    }
    git.deleteBranch({ repoRoot: paths.repoRoot, branch: task.branch, force: true });

    return done('branch', `deleted ${task.branch}`);
  }

  private deleteRemoteBranch(task: TaskState): CancelStepResult {
    const request = { repoRoot: this.deps.paths.repoRoot, remote: TASK_REMOTE, branch: task.branch };
    if (!this.deps.git.remoteBranchExists(request)) {
      return skipped('remote-branch', `no branch on ${TASK_REMOTE}`);
    }
    this.deps.git.deleteRemoteBranch(request);

    return done('remote-branch', `deleted ${TASK_REMOTE}/${task.branch}`);
  }

  private driverTimeoutError(taskId: string): FactoryError {
    return new FactoryError(
      `The driver of ${taskId} did not exit within ${CANCEL_DRIVER_WAIT_MS / 1000} s; run \`fac cancel ${taskId}\` again.`
    );
  }

  private dropFromQueue(taskId: string): CancelStepResult {
    const patched = this.deps.queue.dropDependencies([taskId], 'queued');
    const waiters = this.deps.queue.startedWaiters(taskId);
    const started = this.deps.queue.startEligible();

    const detail = [
      patched.length === 0 ? 'no queued task waits for it' : `removed from the dependencies of ${patched.join(', ')}`,
      ...(started.length === 0 ? [] : [`started ${started.join(', ')}`]),
      ...waiters.map(waiterId => stillWaitsText(waiterId, taskId)),
    ].join('; ');

    return patched.length === 0 && waiters.length === 0 ? skipped('queue', detail) : done('queue', detail);
  }

  private findPullRequest(task: TaskState): Promise<PullRequest | undefined> {
    return this.deps.pullRequests.find({ branch: task.branch, cwd: this.deps.paths.repoRoot });
  }

  /** Whether a driver or a brief update, which both hear the cancel through the inbox, still runs. */
  private isWorkedOn(taskId: string): boolean {
    return this.deps.store.isDriverAlive(taskId) || this.deps.store.isBriefUpdateRunning(taskId);
  }

  /** Under the driver lock: applies the cancel unless a driver already did, and moves the cursor past every event. */
  private markCancelled(taskId: string, event: CancelEvent | undefined): CancelStepResult {
    const { store } = this.deps;
    const lock = store.acquireLock(taskId);
    if (lock === undefined) {
      throw new FactoryError(`A driver of ${taskId} took the lock; run \`fac cancel ${taskId}\` again.`);
    }
    try {
      const task = store.load(taskId);
      this.requireCanCancel(task);
      const cancelled = event === undefined ? task : this.applyCancel(task, event);
      const inboxCursor = store.readInbox(taskId, cancelled.inboxCursor).nextCursor;
      store.save({ ...cancelled, inboxCursor });

      return event === undefined
        ? skipped('status', 'already cancelled')
        : done('status', cancelled.note ?? 'cancelled');
    } finally {
      lock.release();
    }
  }

  private removeWorktree(task: TaskState): CancelStepResult {
    const { git, paths } = this.deps;
    const worktreePath = paths.absolute(task.worktree);
    if (!fs.existsSync(worktreePath)) {
      git.pruneWorktrees(paths.repoRoot);

      return skipped('worktree', 'no worktree');
    }
    git.removeWorktree({ repoRoot: paths.repoRoot, worktreePath, force: true });

    return done('worktree', `removed ${task.worktree}`);
  }

  private requireCanCancel({ id, status }: TaskState): void {
    if (status === 'done' || status === 'split') {
      throw new FactoryError(`Cannot cancel ${id}: it is ${status}.`);
    }
  }

  private requireCancellable(taskId: string): TaskState {
    const task = this.deps.store.load(taskId);
    this.requireCanCancel(task);

    return task;
  }

  private async stopDriver(taskId: string): Promise<CancelStepResult> {
    if (!this.isWorkedOn(taskId)) {
      return skipped('driver', 'no driver running');
    }
    await this.waitForDriverExit(taskId);

    return done('driver', 'stopped the driver');
  }

  private waitForDriverExit(taskId: string): Promise<void> {
    return waitForDriver(this.deps, {
      until: () => !this.isWorkedOn(taskId),
      timeoutMs: CANCEL_DRIVER_WAIT_MS,
      timeoutError: () => this.driverTimeoutError(taskId),
    });
  }
}
