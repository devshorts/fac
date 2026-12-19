import path from 'node:path';

import type { Workflow } from '../../../config/schema.js';
import type { PathRules } from '../../../config/stages/path-rules.js';
import type { RuntimeEnv } from '../../../env/runtime-env.js';
import type { ContentId, GitService } from '../../../git/git-service.js';
import type { FactoryPaths } from '../../../paths/factory-paths.js';
import type { TaskState } from '../../../tasks/task-state.js';

import { parsePathRules } from '../../../config/loader.js';
import { pathsNeedingHuman } from '../../../config/stages/path-rules.js';
import { GitError } from '../../../git/git-error.js';
import { remoteBaseRef } from '../../../git/remote-base-ref.js';
import { TASK_REMOTE } from '../../../git/task-remote.js';
import { BASE_FETCH_TIMEOUT_MS } from '../branches/untouched-branch.js';
import { DriverLog } from '../driver-log.js';

export interface PathRuleCheckDeps {
  paths: FactoryPaths;
  workflow: Pick<Workflow, 'baseBranch' | 'pathRules'>;
  git: Pick<GitService, 'contentIds' | 'fetchBranch' | 'readFileAt' | 'revParse' | 'worktreeChanges'>;
  env: RuntimeEnv;
}

/**
 * Finds the changed files that a person must approve. The rules and the diff both come from the newest commit of the
 * workflow's base branch, also for a stacked task, so a task cannot edit the rules that apply to it.
 */
export class PathRuleCheck {
  private readonly log: DriverLog;

  constructor(private readonly deps: PathRuleCheckDeps) {
    this.log = new DriverLog(deps);
  }

  /**
   * Matching changed files whose working-tree content differs from the content in task.approvedFiles, with their
   * current ContentId; {} when the stage may run. Throws when the base branch or its rules cannot be read, so that a
   * broken rule never lets a change through.
   */
  async unapproved(task: TaskState): Promise<Record<string, ContentId>> {
    const { git, paths } = this.deps;
    const worktree = paths.absolute(task.worktree);
    const baseCommit = this.baseCommit(task.id, worktree);
    const rules = this.rulesAt(worktree, baseCommit);
    if (rules === undefined || rules['needs-human'].length === 0) {
      return {};
    }

    const { committed, uncommitted } = await git.worktreeChanges(worktree, [baseCommit]);
    const changed = [...committed, ...uncommitted].map(file => file.path);
    const current = git.contentIds(worktree, pathsNeedingHuman(rules, changed));
    const approved = task.approvedFiles ?? {};

    return Object.fromEntries(Object.entries(current).filter(([file, id]) => approved[file] !== id));
  }

  private baseCommit(taskId: string, worktree: string): string {
    const { git, workflow } = this.deps;
    const branch = workflow.baseBranch;
    try {
      return git.fetchBranch({ cwd: worktree, remote: TASK_REMOTE, branch, timeoutMs: BASE_FETCH_TIMEOUT_MS });
    } catch (error) {
      if (!(error instanceof GitError)) {
        throw error;
      }
      const ref = remoteBaseRef(git, worktree, branch) ?? `refs/heads/${branch}`;
      const reason = error.message.replace(/\s+/g, ' ');
      this.log.write(taskId, `fetch of ${TASK_REMOTE}/${branch} failed; path rules use ${ref}: ${reason}`);

      return git.revParse(worktree, ref);
    }
  }

  /** A base branch without the file belongs to a repo that does not commit .factory/, so the loaded rules apply. */
  private rulesAt(worktree: string, commit: string): PathRules | undefined {
    const { git, paths, workflow } = this.deps;
    const file = path.relative(paths.repoRoot, paths.workflowFile);
    const text = git.readFileAt(worktree, { ref: commit, file });

    return text === undefined ? workflow.pathRules : parsePathRules({ file: `${workflow.baseBranch}:${file}`, text });
  }
}
