import type { RuntimeEnv } from '../env/runtime-env.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { DriverLock } from '../tasks/task-store.js';

import { FileTaskStore } from '../tasks/file-task-store.js';

/** A FileTaskStore that runs a hook once, right after the first driver lock is released. */
export class ReleaseHookStore extends FileTaskStore {
  private hook: ((taskId: string) => void) | undefined;

  constructor(paths: FactoryPaths, env: RuntimeEnv) {
    super(paths, env);
  }

  override acquireLock(taskId: string): DriverLock | undefined {
    const lock = super.acquireLock(taskId);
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

  onFirstRelease(hook: (taskId: string) => void): void {
    this.hook = hook;
  }
}
