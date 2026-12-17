import type { DriverLock, TaskStore } from '../tasks/task-store.js';

import { FileTaskStore } from '../tasks/file-task-store.js';

/** A FileTaskStore that runs a hook once, right after the first driver or brief lock is released. */
export class ReleaseHookStore extends FileTaskStore {
  private hook: ((taskId: string) => void) | undefined;

  /** The hook store a harness was built with. Throws when it was built with another store. */
  static of(store: TaskStore): ReleaseHookStore {
    if (!(store instanceof ReleaseHookStore)) {
      throw new Error('the harness was not built with a ReleaseHookStore');
    }

    return store;
  }

  override acquireBriefLock(taskId: string): DriverLock | undefined {
    return this.hooked(taskId, super.acquireBriefLock(taskId));
  }

  override acquireLock(taskId: string): DriverLock | undefined {
    return this.hooked(taskId, super.acquireLock(taskId));
  }

  onFirstRelease(hook: (taskId: string) => void): void {
    this.hook = hook;
  }

  private hooked(taskId: string, lock: DriverLock | undefined): DriverLock | undefined {
    if (lock === undefined) {
      return undefined;
    }

    return {
      release: () => {
        lock.release();
        const hook = this.hook;
        this.hook = undefined;
        hook?.(taskId);
      },
    };
  }
}
