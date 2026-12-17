import fs from 'node:fs';
import path from 'node:path';

import { FactoryError } from '../engine/errors.js';
import { type HeldPidLock, type LockContent, LockContentSchema, PidLockFile, type PidProbe } from './pid-lock-file.js';

const FIRST_WAIT_MS = 5;
const LONGEST_WAIT_MS = 100;
const TIMEOUT_MS = 30_000;

export interface StateLockOptions {
  path: string;
  pid: number;
  isPidAlive: PidProbe;
  uniqueSuffix: () => string;
  now: () => Date;
  /** Blocks the thread for ms milliseconds. Default: Atomics.wait. */
  wait?: (ms: number) => void;
}

function blockThread(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** One lock file for every task's state.yaml. Each hold is synchronous and lasts for one read and write. */
export class StateLock {
  private readonly file: PidLockFile<LockContent>;
  private running = false;
  private readonly wait: (ms: number) => void;

  constructor(private readonly options: StateLockOptions) {
    this.wait = options.wait ?? blockThread;

    this.file = new PidLockFile({
      path: options.path,
      schema: LockContentSchema,
      uniqueSuffix: options.uniqueSuffix,
      now: options.now,
      // A hold never outlives its synchronous run, so a lock with our own pid is a leftover of a dead process.
      isOwnerAlive: owner => owner.pid !== options.pid && options.isPidAlive(owner.pid),
    });
  }

  /** Waits for the lock, then runs action and releases. Throws FactoryError after 30 s; a nested run throws Error. */
  run<T>(action: () => T): T {
    if (this.running) {
      throw new Error('StateLock.run cannot be nested');
    }
    const lock = this.acquire();
    this.running = true;
    try {
      return action();
    } finally {
      this.running = false;
      lock.release();
    }
  }

  /** Each try writes, links and deletes a file, so the waits grow: a lock held for 30 s costs some 300 tries. */
  private acquire(): HeldPidLock {
    const { path: lockPath, pid, now } = this.options;
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });

    let waitedMs = 0;
    let nextWaitMs = FIRST_WAIT_MS;

    for (;;) {
      const lock = this.file.acquire({ pid, startedAt: now().toISOString() });
      if (lock !== undefined) {
        return lock;
      }
      if (waitedMs >= TIMEOUT_MS) {
        throw new FactoryError(
          `Could not lock ${lockPath} within ${TIMEOUT_MS / 1000} s: another fac process holds it. ` +
            'If no fac process runs, delete that file.'
        );
      }

      const waitMs = Math.min(nextWaitMs, TIMEOUT_MS - waitedMs);
      this.wait(waitMs);
      waitedMs += waitMs;
      nextWaitMs = Math.min(nextWaitMs * 2, LONGEST_WAIT_MS);
    }
  }
}
