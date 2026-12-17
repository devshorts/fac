import type { BuildCommandEnv } from './engine-contracts.js';

import { type BuiltinEnvName, varEnvName } from '../config/command-env-names.js';
import { shellQuoteWords } from '../process/shell-quote.js';
import { baseBranchOf } from '../tasks/task-stack.js';

export const buildCommandEnv: BuildCommandEnv = ({ task, workflow, paths, cliArgv }) => {
  const builtins: Record<BuiltinEnvName, string> = {
    FAC_TASK_ID: task.id,
    FAC_TASK_TITLE: task.title,
    FAC_TASK_DIR: paths.taskDir(task.id),
    FAC_BRANCH: task.branch,
    FAC_BASE_BRANCH: baseBranchOf(task, workflow),
    FAC_BASE_REF: task.baseRef,
    FAC_WORKTREE: paths.absolute(task.worktree),
    FAC_REPO_ROOT: paths.repoRoot,
    FAC_CLI: shellQuoteWords(cliArgv),
    FAC_SETUP: workflow.setup ?? '',
  };

  const env: Record<string, string> = { ...builtins };

  for (const [key, value] of Object.entries(workflow.vars)) {
    env[varEnvName(key)] = value;
  }

  return env;
};
