import { onTestFinished } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';
import type { CommitInput, WorkflowInput } from './temp-repo.js';

import { DriverHarness } from './driver-harness.js';

const RECORD_BASE = 'echo "$(git rev-parse HEAD) $FAC_BASE_REF $FAC_BASE_BRANCH" >> "$FAC_TASK_DIR/bases.log"';

/** Every stage waits at a gate, so a spec acts between stages. */
const WORKFLOW: WorkflowInput = {
  setup: 'echo ran >> "$FAC_TASK_DIR/setup.log"',
  stages: [
    { name: 'build', description: 'Record the base', run: RECORD_BASE, gate: 'human' },
    {
      name: 'pr',
      description: 'Push the branch',
      run: 'git push -q --force origin "$FAC_BRANCH"',
      gate: 'human',
      publishesBranch: true,
    },
    { name: 'land', description: 'Record the base', run: RECORD_BASE, gate: 'human' },
    { name: 'finish', description: 'Record the base', run: RECORD_BASE, gate: 'human' },
  ],
};

export interface SeenBase {
  head: string | undefined;
  baseRef: string | undefined;
  baseBranch: string | undefined;
}

/**
 * A split task over a real bare origin: a parent, a task below whose branch is pushed with one commit, and a task above
 * that waits for it.
 */
export class StackedTasks {
  get above(): TaskState {
    return this.h.task(this.aboveId);
  }

  get below(): TaskState {
    return this.h.task(this.belowId);
  }

  private aboveId = '';
  private belowId = '';

  private constructor(readonly h: DriverHarness) {}

  /** The running test removes the repositories when it ends. */
  static async create(): Promise<StackedTasks> {
    const h = DriverHarness.create({ workflow: WORKFLOW, personas: [] });
    onTestFinished(() => h.dispose());
    h.repo.addBareOrigin();

    const stacked = new StackedTasks(h);
    const parent = h.newTask('Add billing').id;
    stacked.belowId = stacked.newPart('Add the API', { parent, after: [] });
    stacked.aboveId = stacked.newPart('Add the page', { parent, after: [stacked.belowId] });

    await h.drive(stacked.belowId);
    h.commitInWorktree(stacked.below, { files: { 'api.txt': 'api\n' }, message: 'add api' });
    await stacked.nextStage(stacked.belowId);

    return stacked;
  }

  /** Runs the first stage of the task above, commits its work and pushes the branch. */
  async buildAbove(work: CommitInput = { files: { 'page.txt': 'page\n' }, message: 'add page' }): Promise<void> {
    await this.h.drive(this.aboveId);
    this.h.commitInWorktree(this.above, work);
    await this.nextStage(this.aboveId);
    this.forgetAboveMoved();
  }

  /** Drops branchMoved from the task above, as a pass of a stage with an agent does; WORKFLOW has no such stage. */
  forgetAboveMoved(): void {
    const { branchMoved: _moved, ...task } = this.above;
    this.h.store.save(task);
  }

  /** The base the task's last recording stage saw. */
  lastBase(task: TaskState): SeenBase {
    const line = this.h.taskFile(task.id, 'bases.log')?.trim().split('\n').at(-1);
    const [head, baseRef, baseBranch] = line?.split(' ') ?? [];

    return { head, baseRef, baseBranch };
  }

  /** Squash-merges the branch below into origin's main and leaves its task open; returns the merge commit. */
  mergeBelowOnGitHub(): string {
    const { repo } = this.h;
    const clone = repo.cloneOrigin();
    repo.gitIn(clone, 'merge', '-q', '--squash', `origin/${this.below.branch}`);
    repo.gitIn(clone, 'commit', '-q', '-m', 'add api (#1)');
    repo.gitIn(clone, 'push', '-q', 'origin', 'main');

    return repo.originGit('rev-parse', 'main');
  }

  newPart(title: string, { parent, after }: { parent: string; after: string[] }): string {
    return this.h.app.newTask({ title, brief: 'A part.', hold: { source: 'cli' }, after, parent }).task.id;
  }

  /** Approves the gate the task waits at and runs its next stage. */
  async nextStage(taskId: string): Promise<TaskState> {
    this.h.app.approve(taskId, 'cli');

    return this.h.drive(taskId);
  }

  originHead(task: TaskState): string {
    return this.h.repo.originGit('rev-parse', task.branch);
  }

  /** Commits on the branch below and pushes it; returns the new commit. */
  pushBelow(files: Record<string, string>): string {
    this.h.commitInWorktree(this.below, { files, message: 'more api' });

    return this.pushBelowHead();
  }

  /** Pushes the branch below as it is in its worktree, over what origin has. */
  pushBelowHead(): string {
    this.h.worktreeGit(this.below, 'push', '-q', '--force', 'origin', this.below.branch);

    return this.originHead(this.below);
  }

  /** Rebases the branch above onto origin's main and force-pushes it, as GitHub does after the merge below. */
  rebaseAboveOnGitHub(): string {
    return this.rebaseOnGitHub(this.above, { onto: 'main', upstream: this.originHead(this.below) });
  }

  /** Replays the commits of the task's branch after `upstream` onto origin's `onto`, on origin only; returns its head. */
  rebaseOnGitHub(task: TaskState, { onto, upstream }: { onto: string; upstream: string }): string {
    const { repo } = this.h;
    const clone = repo.cloneOrigin();
    repo.gitIn(clone, 'checkout', '-q', task.branch);
    repo.gitIn(clone, '-c', 'user.name=GitHub', 'rebase', '-q', '--onto', `origin/${onto}`, upstream);
    repo.gitIn(clone, 'push', '-q', '--force', 'origin', task.branch);

    return this.originHead(task);
  }

  setupRuns(task: TaskState): number {
    return task.runs.filter(run => run.kind === 'setup').length;
  }

  /** Squash-merges the branch below into origin's main and finishes its task; returns the merge commit. */
  squashMergeBelow(): string {
    const merged = this.mergeBelowOnGitHub();
    this.h.store.save({ ...this.below, status: 'done' });

    return merged;
  }

  /** Subjects of the commits of the task above since `base`, newest first. */
  subjectsAbove(base: string): string[] {
    return this.h.worktreeGit(this.above, 'log', '--format=%s', `${base}..HEAD`).split('\n');
  }
}
