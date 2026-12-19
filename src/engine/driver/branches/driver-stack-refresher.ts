import fs from 'node:fs';

import type { DiffBases } from '../../../git/git-service.js';
import type { StackStep } from '../../../tasks/task-stack.js';
import type { TaskStack, TaskState } from '../../../tasks/task-state.js';

import { onOneLine } from '../../../config/parsing/one-line.js';
import { TASK_REMOTE } from '../../../git/task-remote.js';
import { FactoryError } from '../../errors.js';
import { DriverLog } from '../driver-log.js';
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

type Updated = Extract<StackRefresh, { kind: 'updated' }>;

type MoveStep = Exclude<StackStep, { kind: 'none' | 'stay' }>;

/** The remote branch a task's branch goes onto, and the task's stack once it is there. */
interface Target {
  step: MoveStep;
  branch: string;
  stack: TaskStack | undefined;
}

/**
 * Keeps a stacked task's branch on the pushed branch of the task below, and moves it to the workflow's base branch when
 * that task is done. Only the task's own commits are replayed. A published branch is moved on the remote as well. When
 * the remote branch has commits this worktree has never had, such as a rebase by GitHub, the local branch goes onto them
 * first.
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

      return this.giveUp(task, target, onOneLine(error.message));
    }
  }

  /** Puts the branch on the remote head when that has commits it has never been at; true when it did. */
  private adoptRemote(task: TaskState): boolean {
    const { git } = this.deps;
    const { branch } = task;
    const cwd = this.worktree(task);
    const remoteHead = this.pushedHead(task);
    if (
      remoteHead === undefined ||
      git.isAncestor(cwd, { ancestor: remoteHead, descendant: 'HEAD' }) ||
      git.hasBeenAt(cwd, { branch, commit: remoteHead })
    ) {
      return false;
    }

    const seen = git.forkPoint(cwd, `refs/remotes/${remoteName(branch)}`);
    if (seen === undefined) {
      this.log.write(task.id, `${remoteName(branch)} has commits that fac cannot place; it pushes nothing over them`);

      return false;
    }

    git.rebaseOnto(cwd, { onto: remoteHead, upstream: seen });
    git.setTrackingBranch(cwd, { remote: TASK_REMOTE, branch, commit: remoteHead });
    this.log.write(task.id, `put ${branch} on ${remoteHead}, which ${remoteName(branch)} got from elsewhere`);

    return true;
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
   * The last commit under the task's own. The local branch below and where it has been count too, because a stage or
   * GitHub may have rebased onto commits of it that are newer than baseRef, and it may have been rewritten since.
   */
  private forkPoint(task: TaskState, target: Target, tip: string): string {
    const { git } = this.deps;
    const worktree = this.worktree(task);
    const below = task.stack?.branch ?? target.branch;
    const local = git.branchExists(worktree, below) ? [`refs/heads/${below}`] : [];
    const earlier = git.forkPoint(worktree, `refs/heads/${below}`);
    const bases: DiffBases = [task.baseRef, tip, ...local, ...(earlier === undefined ? [] : [earlier])];

    return git.mergeBase(worktree, 'HEAD', bases);
  }

  private giveUp(task: TaskState, target: Target, reason: string): StackRefresh {
    if (task.stack === undefined) {
      const failure = `${moveFailure(task, target)}: ${reason}`;
      this.log.write(task.id, failure);

      return { kind: 'blocked', reason: failure };
    }

    this.logKeptBase(task, target, reason);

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

  private logKeptBase(task: TaskState, target: Target, reason: string): void {
    this.log.write(task.id, `${moveFailure(task, target)}; ${continuesOnBase(task)} ${task.baseRef}: ${reason}`);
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

  /** Like replayOnto, for a branch that just took over the remote one: its new base and files stand when it stays. */
  private putAdoptedOn(task: TaskState & { stack: TaskStack }, target: Target, tip: string): StackRefresh {
    const isLeaving = target.step.kind === 'leave';
    const upstream = this.forkPoint(task, target, tip);
    // GitHub has moved the branch off the stack; moving it again would only restart CI.
    if (isLeaving && this.deps.git.isAncestor(this.worktree(task), { ancestor: upstream, descendant: tip })) {
      return { kind: 'updated', baseRef: upstream, stack: undefined, moved: true };
    }
    let onBase: string | undefined;
    try {
      onBase = isLeaving ? undefined : this.rebasedOntoBase(task, tip);
    } catch (error) {
      if (!(error instanceof FactoryError)) {
        throw error;
      }

      this.log.write(
        task.id,
        `could not check whether ${task.branch} is on the base branch: ${onOneLine(error.message)}`
      );

      return { kind: 'updated', baseRef: upstream, stack: task.stack, moved: true };
    }

    if (onBase !== undefined) {
      return { kind: 'updated', baseRef: onBase, stack: undefined, moved: true };
    }

    try {
      return { ...this.replayOnto(task, target, { tip, upstream }), moved: true };
    } catch (error) {
      if (!(error instanceof FactoryError)) {
        throw error;
      }
      this.logKeptBase({ ...task, baseRef: upstream }, target, onOneLine(error.message));
      const stack = isLeaving ? { ...task.stack, landed: true } : task.stack;

      return { kind: 'updated', baseRef: upstream, stack, moved: true };
    }
  }

  private putOn(task: TaskState, target: Target): StackRefresh {
    const tip = this.fetch(task, target.branch);
    if (task.stack !== undefined) {
      if (this.adoptRemote(task)) {
        return this.putAdoptedOn({ ...task, stack: task.stack }, target, tip);
      }
      if (target.step.kind === 'follow' && tip === task.baseRef) {
        return { kind: 'kept' };
      }
    }

    return this.replayOnto(task, target, { tip, upstream: this.forkPoint(task, target, tip) });
  }

  /** The commit HEAD shares with the base branch when GitHub rebased HEAD off the branch below onto it; else undefined. */
  private rebasedOntoBase(task: TaskState, tip: string): string | undefined {
    const { git, config } = this.deps;
    const cwd = this.worktree(task);
    if (git.isAncestor(cwd, { ancestor: tip, descendant: 'HEAD' })) {
      return undefined;
    }

    const baseHead = this.fetch(task, config.workflow.baseBranch);
    const onBase = git.mergeBase(cwd, 'HEAD', [baseHead]);

    return git.isAncestor(cwd, { ancestor: onBase, descendant: tip }) ? undefined : onBase;
  }

  private replayOnto(task: TaskState, target: Target, { tip, upstream }: { tip: string; upstream: string }): Updated {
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

function moveFailure(task: TaskState, target: Target): string {
  return `could not move ${task.branch} to ${remoteName(target.branch)}`;
}

function remoteName(branch: string): string {
  return `${TASK_REMOTE}/${branch}`;
}
