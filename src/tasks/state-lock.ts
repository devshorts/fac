import fs from 'node:fs';
import path from 'node:path';

import type { DriverLock } from './task-store.js';

import { FactoryError } from '../engine/errors.js';
import { DriverLockFile, type PidProbe } from './driver-lock-file.js';

const RETRY_MS = 5;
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
  private readonly file: DriverLockFile;
  private running = false;
  private readonly wait: (ms: number) => void;

  constructor(private readonly options: StateLockOptions) {
    this.wait = options.wait ?? blockThread;

    this.file = new DriverLockFile({
      path: options.path,
      uniqueSuffix: options.uniqueSuffix,
      now: options.now,
      // A hold never outlives its synchronous run, so a lock with our own pid is a leftover of a dead process.
      isPidAlive: pid => pid !== options.pid && options.isPidAlive(pid),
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

  private acquire(): DriverLock {
    const { path: lockPath, pid, now } = this.options;
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });

    for (let waitedMs = 0; ; waitedMs += RETRY_MS) {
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
      this.wait(RETRY_MS);
    }
  }
}
