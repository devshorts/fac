import type { FactoryAppApi, TaskView } from '../../../engine/engine-contracts.js';
import type { ChangeSet } from '../../../git/change-set.js';
import type { WorktreeChangesRead } from '../../dashboard/use-worktree-changes.js';

import { FactoryError } from '../../../engine/errors.js';
import { GitError } from '../../../git/git-error.js';
import { changeSizeKey } from '../../../views/change-size.js';

/** What the Files tab got when it asked for the changes. */
export type ChangesRead =
  | { readonly kind: 'read'; readonly set: ChangeSet }
  /** message may span lines. */
  | { readonly kind: 'failed'; readonly message: string };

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
 * Changes when HEAD moves, a run ends, the user refreshes, the task changes or the Changes card shows other changes:
 * the moments worth three git diffs.
 */
export function changesKey({ view, head, refresh, worktree }: ChangesRequest): string {
  return `${changeSizeKey(view)}:${head}:${refresh}:${JSON.stringify(worktree)}`;
}

export function readChangeSet(app: Pick<FactoryAppApi, 'changeSet'>, taskId: string): ChangesRead {
  try {
    return { kind: 'read', set: app.changeSet(taskId) };
  } catch (error) {
    if (error instanceof FactoryError) {
      return { kind: 'failed', message: failureMessage(error) };
    }
    throw error;
  }
}

/** Git's own words when it printed any: the command line around them is long and adds nothing. */
function failureMessage(error: FactoryError): string {
  const stderr = error instanceof GitError ? error.stderr.trim() : '';

  return stderr === '' ? error.message : stderr;
}
