import type { GitService } from './git-service.js';

import { resolveRef } from './resolve-ref.js';
import { TASK_REMOTE } from './task-remote.js';

/** The remote-tracking ref of the base branch when it exists at `cwd`; undefined otherwise. */
export function remoteBaseRef(
  git: Pick<GitService, 'revParse'>,
  cwd: string,
  baseBranch: string | undefined
): string | undefined {
  if (baseBranch === undefined) {
    return undefined;
  }
  const ref = `${TASK_REMOTE}/${baseBranch}`;

  return resolveRef(git, cwd, ref) === undefined ? undefined : ref;
}
