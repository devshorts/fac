import type { DriverLock } from '../../tasks/task-store.js';

/** Releases the underlying lock at most once, whether the drive loop or an interrupt gets there first. */
export class HeldLock {
  private released = false;

  constructor(
    readonly taskId: string,
    private readonly lock: DriverLock
  ) {}

  release(): void {
    if (this.released) {
      return;
    }
    this.released = true;
    this.lock.release();
  }
}
