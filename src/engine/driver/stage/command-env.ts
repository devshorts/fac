import type { Persona } from '../../../config/schema.js';
import type { BuildCommandEnv } from '../../engine-contracts.js';

import { CHECK_VAR, checkCommandOf } from '../../../config/stages/check-command.js';
import { type BuiltinEnvName, varEnvName } from '../../../config/stages/command-env-names.js';
import { shellQuoteWords } from '../../../process/shell-quote.js';
import { baseBranchOf } from '../../../tasks/task-stack.js';
import { needScopeChecks, type TouchedScopes } from '../checks/task-scopes.js';

export type CheckRunner = { kind: 'command' } | { kind: 'persona'; permissions: Persona['permissions'] };

/** Whether FAC_VAR_CHECK also runs `fac check-scopes <id>`. */
export function runsScopeChecks(runner: CheckRunner, touched: TouchedScopes): boolean {
  if (runner.kind === 'command') {
    return needScopeChecks(touched);
  }

  // claude lets a persona with fewer permissions run exactly vars.check, so a longer command would be denied.
  // check-scopes works out the scopes when it runs, so a full persona gets it even outside the planned folders.
  return runner.permissions === 'full' && touched.hasScopeFiles;
}

export const buildCommandEnv: BuildCommandEnv = ({ task, workflow, paths, cliArgv, scopeChecks = false }) => {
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
    FAC_CHECK_RUNS_SCOPES: scopeChecks ? 'true' : '',
  };

  const env: Record<string, string> = { ...builtins };

  for (const [key, value] of Object.entries(workflow.vars)) {
    env[varEnvName(key)] = value;
  }

  if (scopeChecks) {
    const checks = [checkCommandOf(workflow.vars), `${cli} check-scopes ${task.id}`];
    env[varEnvName(CHECK_VAR)] = checks.filter(check => check !== undefined).join(' && ');
  }

  return env;
};
