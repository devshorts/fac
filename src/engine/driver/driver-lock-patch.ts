import type { TaskState } from '../../tasks/task-state.js';
import type { TaskStore } from '../../tasks/task-store.js';

/** Returns the state to save, or undefined to save nothing. */
export type LockedPatch = (task: TaskState) => TaskState | undefined;

/**
 * Loads, patches and saves a task while holding its driver lock, so the write never races a driver. False when a
 * driver holds the lock or the patch returns undefined.
 */
export function patchUnderDriverLock(
  store: Pick<TaskStore, 'acquireLock' | 'load' | 'save'>,
  taskId: string,
  patch: LockedPatch
): boolean {
  const lock = store.acquireLock(taskId);
  if (lock === undefined) {
    return false;
  }

  try {
    const patched = patch(store.load(taskId));
    if (patched === undefined) {
      return false;
    }
    store.save(patched);

    return true;
  } finally {
    lock.release();
  }
}
