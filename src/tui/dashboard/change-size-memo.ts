import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import { FactoryError } from '../../engine/errors.js';
import { changeSizeKey, summarizeChanges, type ChangeSize } from '../../views/change-size.js';

/** Runs git for the change size only when the selection, the ended runs or the refresh count change, never per render. */
export class ChangeSizeMemo {
  private key: string | undefined;
  private value: ChangeSize | undefined;

  /** A FactoryError (GitError included) reads as unknown. */
  read(app: Pick<FactoryAppApi, 'worktreeChanges'>, view: TaskView, refresh: number): ChangeSize | undefined {
    const key = `${changeSizeKey(view)}:${refresh}`;
    if (key === this.key) return this.value;

    this.key = key;
    this.value = readChangeSize(app, view.task.id);
    return this.value;
  }
}

function readChangeSize(app: Pick<FactoryAppApi, 'worktreeChanges'>, taskId: string): ChangeSize | undefined {
  try {
    const changes = app.worktreeChanges(taskId);
    return changes === undefined ? undefined : summarizeChanges(changes);
  } catch (error) {
    if (error instanceof FactoryError) return undefined;
    throw error;
  }
}
