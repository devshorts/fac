import fs from 'node:fs';
import path from 'node:path';

import type { FactoryConfig, TaskSize } from '../../config/schema.js';
import type { RuntimeEnv } from '../../env/runtime-env.js';
import type { GitService } from '../../git/git-service.js';
import type { FactoryPaths } from '../../paths/factory-paths.js';
import type { Hold, TaskKind, TaskState, TicketRef } from '../../tasks/task-state.js';
import type { TaskStore } from '../../tasks/task-store.js';

import { snapshotFactoryDir } from '../../onboard/factory-snapshot.js';
import { ONBOARDING_FILES } from '../../onboard/onboarding-files.js';
import { briefHeading, TASK_BRIEF_FILE } from '../../tasks/task-brief.js';
import { FactoryError } from '../errors.js';
import { configForTask } from '../workflow/task-workflow.js';
import { taskSlug } from './task-slug.js';

export interface TaskCreatorDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  store: Pick<TaskStore, 'init' | 'writeTaskFile'>;
  git: GitService;
  env: RuntimeEnv;
}

export interface NewTaskPlan {
  id: string;
  title: string;
  brief: string;
  kind: TaskKind;
  size: TaskSize | undefined;
  queueRank: string;
  dependsOn: string[];
  hold?: Hold;
  /** The task holds for a talk once it has passed the workflow's brainstorm stop. */
  brainstorm?: true;
  parent?: string;
  partFile?: string;
  ticket?: TicketRef;
}

type StartFields = Pick<NewTaskPlan, 'brainstorm' | 'dependsOn' | 'hold' | 'queueRank' | 'size'>;

/** What createTask made in git before it failed; undefined fields were not created. */
interface CreatedGitObjects {
  /** Set once `git worktree add -b <branch>` succeeded, i.e. this call created the branch. */
  branch?: string;
}

/** Makes the worktree, branch, brief and state of a task whose id is already allocated. */
export class TaskCreator {
  constructor(private readonly deps: TaskCreatorDeps) {}

  /** Throws a FactoryError, with everything it made removed again, when the task cannot be created. */
  create(plan: NewTaskPlan): TaskState {
    const created: CreatedGitObjects = {};
    try {
      return this.createTask(plan, branch => {
        created.branch = branch;
      });
    } catch (error) {
      this.discardCreated(plan.id, created);
      const reason = error instanceof Error ? error.message : String(error);
      throw new FactoryError(`Could not create ${plan.id}: ${reason}`);
    }
  }

  /** Removes the worktree, branch and folder of a task that create returned. */
  discard(task: Pick<TaskState, 'branch' | 'id'>): void {
    this.discardCreated(task.id, { branch: task.branch });
  }

  /** Onboarding proposes baseBranch, so an onboard task starts from whatever is checked out. */
  private baseRefName(kind: TaskKind): string {
    return kind === 'onboard' ? 'HEAD' : this.deps.config.workflow.baseBranch;
  }

  private createTask(plan: NewTaskPlan, onWorktreeAdded: (branch: string) => void): TaskState {
    const { store, git, paths, config } = this.deps;
    const slug = taskSlug(plan.title);
    const branch = `${config.workflow.branchPrefix}${plan.id}${slug === '' ? '' : `-${slug}`}`;
    const baseRef = git.revParse(paths.repoRoot, this.baseRefName(plan.kind));
    const worktree = paths.relativeWorktree(plan.id);
    git.addWorktree({ repoRoot: paths.repoRoot, worktreePath: paths.absolute(worktree), branch, baseRef });
    onWorktreeAdded(branch);
    store.writeTaskFile(plan.id, TASK_BRIEF_FILE, `${briefHeading(plan.title)}\n\n${plan.brief}`);
    if (plan.kind === 'onboard') {
      snapshotFactoryDir({
        factoryDir: paths.factoryDir,
        target: path.join(paths.taskDir(plan.id), ONBOARDING_FILES.current),
      });
    }

    const state = this.initialState(
      {
        id: plan.id,
        title: plan.title,
        kind: plan.kind,
        branch,
        worktree,
        baseRef,
        ...(plan.parent === undefined ? {} : { parent: plan.parent }),
        ...(plan.partFile === undefined ? {} : { partFile: plan.partFile }),
        ...(plan.ticket === undefined ? {} : { ticket: plan.ticket }),
      },
      plan
    );

    store.init(state);

    return state;
  }

  /** Best effort: the original failure is what the user needs to see, so cleanup errors are not rethrown. */
  private discardCreated(taskId: string, created: CreatedGitObjects): void {
    const { paths, git } = this.deps;
    if (created.branch !== undefined) {
      try {
        git.removeWorktree({
          repoRoot: paths.repoRoot,
          worktreePath: paths.absolute(paths.relativeWorktree(taskId)),
          force: true,
        });
      } catch {
        // The task folder below is still removed; a leftover worktree shows in `git worktree list`.
      }

      try {
        git.deleteBranch({ repoRoot: paths.repoRoot, branch: created.branch, force: true });
      } catch {
        // Git refuses while the worktree above still exists; a leftover branch shows in `git branch`.
      }
    }
    fs.rmSync(paths.taskDir(taskId), { recursive: true, force: true });
  }

  private initialState(
    input: Pick<
      TaskState,
      'baseRef' | 'branch' | 'id' | 'kind' | 'parent' | 'partFile' | 'ticket' | 'title' | 'worktree'
    >,
    start: StartFields
  ): TaskState {
    const first = configForTask(this.deps.config, input).workflow.stages[0];
    if (first === undefined) {
      throw new FactoryError('The workflow has no stages; add one to .factory/factory.yaml');
    }
    const now = this.deps.env.now().toISOString();

    return {
      ...input,
      stage: first.name,
      status: 'ready',
      setupDone: false,
      loops: {},
      conflictLoops: {},
      cycles: 0,
      inboxCursor: 0,
      runs: [],
      ...(start.size === undefined ? {} : { size: { value: start.size, source: 'given' as const } }),
      queueRank: start.queueRank,
      dependsOn: start.dependsOn,
      ...(start.hold === undefined ? {} : { hold: start.hold }),
      ...(start.brainstorm === undefined ? {} : { brainstorm: { untilStop: start.brainstorm } }),
      createdAt: now,
      updatedAt: now,
    };
  }
}
