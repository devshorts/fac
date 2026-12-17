import type { DriverLock, TaskStore } from '../tasks/task-store.js';

import { FileTaskStore } from '../tasks/file-task-store.js';

/** A FileTaskStore that runs a hook once, while the first driver lock it hands out is held. */
export class AcquireHookStore extends FileTaskStore {
  private hook: (() => void) | undefined;

  /** The hook store a harness was built with. Throws when it was built with another store. */
  static of(store: TaskStore): AcquireHookStore {
    if (!(store instanceof AcquireHookStore)) {
      throw new Error('the harness was not built with an AcquireHookStore');
    }

    return store;
  }

  override acquireLock(taskId: string): DriverLock | undefined {
    const lock = super.acquireLock(taskId);
    const hook = this.hook;
    if (lock !== undefined) {
      this.hook = undefined;
      hook?.();
    }

    return lock;
  }

  onFirstAcquire(hook: () => void): void {
    this.hook = hook;
  }
}
