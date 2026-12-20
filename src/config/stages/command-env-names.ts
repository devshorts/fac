export const BUILTIN_ENV_NAMES = [
  'FAC_TASK_ID',
  'FAC_TASK_TITLE',
  'FAC_TASK_DIR',
  'FAC_BRANCH',
  'FAC_BASE_BRANCH',
  'FAC_BASE_REF',
  'FAC_BRANCH_MOVED',
  'FAC_WORKTREE',
  'FAC_REPO_ROOT',
  'FAC_CLI',
  'FAC_SETUP',
  'FAC_CHECK_RUNS_SCOPES',
] as const;
export type BuiltinEnvName = (typeof BUILTIN_ENV_NAMES)[number];

export function upperSnake(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

export function varEnvName(key: string): string {
  return `FAC_VAR_${upperSnake(key)}`;
}
