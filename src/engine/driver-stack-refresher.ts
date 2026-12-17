import fs from 'node:fs';

import type { DiffBases } from '../git/git-service.js';
import type { StackStep } from '../tasks/task-stack.js';
import type { TaskStack, TaskState } from '../tasks/task-state.js';

import { TASK_REMOTE } from '../git/task-remote.js';
import { DriverLog } from './driver-log.js';
import { FactoryError } from './errors.js';
import { BASE_FETCH_TIMEOUT_MS, type BaseRefresherDeps, continuesOnBase, isUntouched } from './untouched-branch.js';

const PUSH_TIMEOUT_MS = 120_000;

export type StackRefresh =
  | { kind: 'kept' }
  /** moved: the branch's commits changed, so setup runs again. stack is undefined off the stack. */
  | { kind: 'updated'; baseRef: string; stack: TaskStack | undefined; moved: boolean }
  /** The branch below is gone from origin while its task is open; the task goes on when that task is done. */
  | { kind: 'waiting' }
  /** The task has not started on the branch below and cannot. */
  | { kind: 'blocked'; reason: string };

type MoveStep = Exclude<StackStep, { kind: 'none' | 'stay' }>;

/** The remote branch a task's branch goes onto, and the task's stack once it is there. */
interface Target {
  step: MoveStep;
  branch: string;
  stack: TaskStack | undefined;
}

/**
 * Keeps a stacked task's branch on the pushed branch of the task below, and moves it to the workflow's base branch when
 * that task is done. Only the task's own commits are replayed. A published branch is moved on the remote as well.
 */
export class StackRefresher {
  private readonly log: DriverLog;

  constructor(private readonly deps: BaseRefresherDeps) {
    this.log = new DriverLog(deps);
  }

  /** Never throws GitError. */
  refresh(task: TaskState, step: Exclude<StackStep, { kind: 'none' }>): StackRefresh {
    if (step.kind === 'stay') {
      return { kind: 'kept' };
    }
    const target = this.targetOf(step);
    try {
      if (task.stack === undefined && !isUntouched(task, this.deps)) {
        return { kind: 'kept' };
      }
      this.requireMovable(task);

      return this.putOn(task, target);
    } catch (error) {
      if (!(error instanceof FactoryError)) {
        throw error;
      }

      if (target.step.kind === 'follow' && this.isGoneFromOrigin(target.branch)) {
        this.log.write(task.id, `${remoteName(target.branch)} is gone; ${task.id} waits for ${target.step.below.id}`);

        return { kind: 'waiting' };
      }

      return this.giveUp(task, target, error.message.replace(/\s+/g, ' '));
    }
  }

  private fetch(task: TaskState, branch: string): string {
    try {
      return this.deps.git.fetchBranch({
        cwd: this.worktree(task),
        remote: TASK_REMOTE,
        branch,
        timeoutMs: BASE_FETCH_TIMEOUT_MS,
      });
    } catch (error) {
      if (error instanceof FactoryError) {
        throw new FactoryError(`fetch of ${remoteName(branch)} failed: ${error.message}`);
      }
      throw error;
    }
  }

  /**
   * The last commit under the task's own. The local branch below counts too, because a stage may have rebased onto
   * commits of it that are newer than baseRef.
   */
  private forkPoint(task: TaskState, target: Target, tip: string): string {
    const { git } = this.deps;
    const worktree = this.worktree(task);
    const below = task.stack?.branch ?? target.branch;
    const local = git.branchExists(worktree, below) ? [`refs/heads/${below}`] : [];
    const bases: DiffBases = [task.baseRef, tip, ...local];

    return git.mergeBase(worktree, 'HEAD', bases);
  }

  private giveUp(task: TaskState, target: Target, reason: string): StackRefresh {
    const failure = `could not move ${task.branch} to ${remoteName(target.branch)}`;
    if (task.stack === undefined) {
      this.log.write(task.id, `${failure}: ${reason}`);

      return { kind: 'blocked', reason: `${failure}: ${reason}` };
    }

    this.log.write(task.id, `${failure}; ${continuesOnBase(task)} ${task.baseRef}: ${reason}`);

    return target.step.kind === 'leave'
      ? { kind: 'updated', baseRef: task.baseRef, stack: { ...task.stack, landed: true }, moved: false }
      : { kind: 'kept' };
  }

  /** Whether origin lacks the branch; a failed lookup counts as not gone, so the original failure stands. */
  private isGoneFromOrigin(branch: string): boolean {
    try {
      return !this.deps.git.remoteBranchExists({
        repoRoot: this.deps.paths.repoRoot,
        remote: TASK_REMOTE,
        branch,
        timeoutMs: BASE_FETCH_TIMEOUT_MS,
      });
    } catch (error) {
      if (error instanceof FactoryError) {
        return false;
      }
      throw error;
    }
  }

  private move(task: TaskState, range: { onto: string; upstream: string }): void {
    const { git } = this.deps;
    const worktree = this.worktree(task);
    const head = git.revParse(worktree, 'HEAD');
    const isPushed = this.pushedHead(task) === head;

    git.rebaseOnto(worktree, range);
    if (isPushed) {
      this.pushOver(task, head);
    }
  }

  /** The commit of the task's branch on the remote; undefined when it is not there. */
  private pushedHead(task: TaskState): string | undefined {
    const { git, paths } = this.deps;

    const isPushed = git.remoteBranchExists({
      repoRoot: paths.repoRoot,
      remote: TASK_REMOTE,
      branch: task.branch,
      timeoutMs: BASE_FETCH_TIMEOUT_MS,
    });

    return isPushed ? this.fetch(task, task.branch) : undefined;
  }

  /** Puts the local branch back at `head` when the remote one cannot follow, so that the two never part. */
  private pushOver(task: TaskState, head: string): void {
    const { git } = this.deps;
    const cwd = this.worktree(task);
    try {
      git.replaceRemoteBranch({
        cwd,
        remote: TASK_REMOTE,
        branch: task.branch,
        expected: head,
        timeoutMs: PUSH_TIMEOUT_MS,
      });
    } catch (error) {
      git.resetHard(cwd, head);
      throw error;
    }
  }

  private putOn(task: TaskState, target: Target): StackRefresh {
    const tip = this.fetch(task, target.branch);
    if (task.stack !== undefined && target.step.kind === 'follow' && tip === task.baseRef) {
      return { kind: 'kept' };
    }

    const upstream = this.forkPoint(task, target, tip);
    const moved = upstream !== tip;
    if (moved) {
      this.move(task, { onto: tip, upstream });
      this.log.write(task.id, `moved ${task.branch} from ${task.baseRef} to ${tip} (${remoteName(target.branch)})`);
    }

    return { kind: 'updated', baseRef: tip, stack: target.stack, moved };
  }

  private requireMovable(task: TaskState): void {
    const worktree = this.worktree(task);
    if (!fs.existsSync(worktree)) {
      throw new FactoryError(`the worktree ${task.worktree} is gone`);
    }
    if (this.deps.git.currentBranch(worktree) !== task.branch) {
      throw new FactoryError(`${task.worktree} is not on ${task.branch}`);
    }
    if (!this.deps.git.isClean(worktree)) {
      throw new FactoryError(`${task.worktree} has uncommitted changes`);
    }
  }

  private targetOf(step: MoveStep): Target {
    if (step.kind === 'leave') {
      return { step, branch: this.deps.config.workflow.baseBranch, stack: undefined };
    }
    const { id, branch } = step.below;

    return { step, branch, stack: { taskId: id, branch, landed: false } };
  }

  private worktree(task: TaskState): string {
    return this.deps.paths.absolute(task.worktree);
  }
}

function remoteName(branch: string): string {
  return `${TASK_REMOTE}/${branch}`;
}
