import type { DriverLock } from '../tasks/task-store.js';

import { FileTaskStore } from '../tasks/file-task-store.js';

/** A FileTaskStore that runs a hook once, while the first driver lock it hands out is held. */
export class AcquireHookStore extends FileTaskStore {
  private hook: (() => void) | undefined;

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
