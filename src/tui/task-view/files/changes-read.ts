import type { FactoryAppApi, TaskView } from '../../../engine/engine-contracts.js';
import type { ChangeSet } from '../../../git/change-set.js';
import type { WorktreeChangesRead } from '../../dashboard/use-worktree-changes.js';

import { errorMessage, FactoryError } from '../../../engine/errors.js';
import { GitError } from '../../../git/git-error.js';
import { changeSizeKey } from '../../../views/change-size.js';

/** How a read ended. message may span lines. unexpected: the error was not a FactoryError (GitError is one). */
export type ChangesResult =
  | { readonly kind: 'read'; readonly set: ChangeSet }
  | { readonly kind: 'failed'; readonly message: string; readonly unexpected: boolean };

/** What the Files tab knows of the changes. loading: nothing has been read yet for the shown task. */
export type ChangesRead = { readonly kind: 'loading' } | ChangesResult;

export interface ChangesRequest {
  readonly view: TaskView;
  /** The worktree's HEAD; undefined when the worktree is gone. */
  readonly head: string | undefined;
  /** Counts the presses of the refresh key. */
  readonly refresh: number;
  /** What the Changes card and the detail pane show; undefined before the first read. */
  readonly worktree: WorktreeChangesRead | undefined;
}

/**
 * Changes when HEAD moves, a run ends, the user refreshes, the task changes, or the list or the content of the
 * uncommitted files changes: the moments worth three git diffs.
 */
export function changesKey({ view, head, refresh, worktree }: ChangesRequest): string {
  return `${changeSizeKey(view)}:${head}:${refresh}:${JSON.stringify(worktree)}`;
}

/** Never rejects. */
export async function readChangeSet(app: Pick<FactoryAppApi, 'changeSet'>, taskId: string): Promise<ChangesResult> {
  try {
    return { kind: 'read', set: await app.changeSet(taskId) };
  } catch (error) {
    return error instanceof FactoryError
      ? { kind: 'failed', message: failureMessage(error), unexpected: false }
      : { kind: 'failed', message: errorMessage(error), unexpected: true };
  }
}

/** Git's own words when it printed any: the command line around them is long and adds nothing. */
function failureMessage(error: FactoryError): string {
  const stderr = error instanceof GitError ? error.stderr.trim() : '';

  return stderr === '' ? error.message : stderr;
}
