import type { GitService } from './git-service.js';

import { FactoryError } from '../engine/errors.js';

/** The commit `ref` names at `cwd`; undefined when git cannot resolve it. */
export function resolveRef(git: Pick<GitService, 'revParse'>, cwd: string, ref: string): string | undefined {
  try {
    return git.revParse(cwd, ref);
  } catch (error) {
    if (error instanceof FactoryError) {
      return undefined;
    }
    throw error;
  }
}
