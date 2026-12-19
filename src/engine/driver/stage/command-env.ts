import type { BuildCommandEnv } from '../../engine-contracts.js';

import { CHECK_VAR, checkCommandOf } from '../../../config/stages/check-command.js';
import { type BuiltinEnvName, varEnvName } from '../../../config/stages/command-env-names.js';
import { shellQuoteWords } from '../../../process/shell-quote.js';
import { baseBranchOf } from '../../../tasks/task-stack.js';

export const buildCommandEnv: BuildCommandEnv = ({ task, workflow, paths, cliArgv, hasScopes = false }) => {
  const cli = shellQuoteWords(cliArgv);

  const builtins: Record<BuiltinEnvName, string> = {
    FAC_TASK_ID: task.id,
    FAC_TASK_TITLE: task.title,
    FAC_TASK_DIR: paths.taskDir(task.id),
    FAC_BRANCH: task.branch,
    FAC_BASE_BRANCH: baseBranchOf(task, workflow),
    FAC_BASE_REF: task.baseRef,
    FAC_BRANCH_MOVED: task.branchMoved === true ? 'true' : '',
    FAC_WORKTREE: paths.absolute(task.worktree),
    FAC_REPO_ROOT: paths.repoRoot,
    FAC_CLI: cli,
    FAC_SETUP: workflow.setup ?? '',
  };

  const env: Record<string, string> = { ...builtins };

  for (const [key, value] of Object.entries(workflow.vars)) {
    env[varEnvName(key)] = value;
  }

  if (hasScopes) {
    const checks = [checkCommandOf(workflow.vars), `${cli} check-scopes ${task.id}`];
    env[varEnvName(CHECK_VAR)] = checks.filter(check => check !== undefined).join(' && ');
  }

  return env;
};
