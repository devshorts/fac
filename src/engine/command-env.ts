import type { BuildCommandEnv } from './engine-contracts.js';

export function upperSnake(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

export const buildCommandEnv: BuildCommandEnv = ({ task, workflow, paths }) => {
  const env: Record<string, string> = {
    FAC_TASK_ID: task.id,
    FAC_TASK_TITLE: task.title,
    FAC_TASK_DIR: paths.taskDir(task.id),
    FAC_BRANCH: task.branch,
    FAC_BASE_BRANCH: workflow.baseBranch,
    FAC_BASE_REF: task.baseRef,
    FAC_WORKTREE: paths.absolute(task.worktree),
    FAC_REPO_ROOT: paths.repoRoot,
  };
  for (const [key, value] of Object.entries(workflow.vars)) {
    env[`FAC_VAR_${upperSnake(key)}`] = value;
  }
  return env;
};
