import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import { FactoryError } from '../../engine/errors.js';
import { changeSizeKey } from '../../views/change-size.js';
import type { ChangeSet } from '../../views/changed-files.js';

export interface ChangesRequest {
  readonly view: TaskView;
  /** The worktree's HEAD; undefined when the worktree is gone. */
  readonly head: string | undefined;
  /** Counts the presses of the refresh key. */
  readonly refresh: number;
}

/** Runs the Files tab's git diffs only when the tab opens, HEAD moves, a run ends or the user refreshes, never per render. */
export class ChangesMemo {
  private key: string | undefined;
  private value: ChangeSet | FactoryError | undefined;

  /** A FactoryError (GitError included) is returned, and kept like a result. */
  read(app: Pick<FactoryAppApi, 'changeSet'>, { view, head, refresh }: ChangesRequest): ChangeSet | FactoryError {
    const key = `${changeSizeKey(view)}:${head}:${refresh}`;
    if (key === this.key && this.value !== undefined) return this.value;

    const value = readChangeSet(app, view.task.id);
    this.key = key;
    this.value = value;
    return value;
  }

  /** Drops the result, so the next read runs git. */
  forget(): void {
    this.key = undefined;
    this.value = undefined;
  }
}

function readChangeSet(app: Pick<FactoryAppApi, 'changeSet'>, taskId: string): ChangeSet | FactoryError {
  try {
    return app.changeSet(taskId);
  } catch (error) {
    if (error instanceof FactoryError) return error;
    throw error;
  }
}
