import type { RuntimeEnv } from '../env/runtime-env.js';
import type { TimerScheduler } from '../env/timer-scheduler.js';
import type { DriverLock } from '../tasks/task-store.js';

import { DriverLockFile, type PidProbe } from '../tasks/driver-lock-file.js';

const DEFAULT_POLL_MS = 500;

/** With the suite itself, it fits the 10 minutes an agent's command may take. */
const DEFAULT_MAX_WAIT_MS = 420_000;

export interface SuiteTurnOptions {
  /** Absolute; the same path in every worktree of the repo. */
  lockPath: string;
  pid: number;
  isPidAlive: PidProbe;
  env: RuntimeEnv;
  timers: TimerScheduler;
  /** ms between tries; default 500. */
  pollMs?: number;
  /** ms; default 420_000. */
  maxWaitMs?: number;
  /** Called once, when the first try fails. */
  onWait: (lockPath: string) => void;
}

/** Lets one test run at a time start its suite. Waiting runs have no order. */
export class SuiteTurn {
  private readonly lock: DriverLockFile;
  private readonly maxWaitMs: number;
  private readonly pollMs: number;

  constructor(private readonly options: SuiteTurnOptions) {
    const { env, isPidAlive, lockPath } = options;

    this.lock = new DriverLockFile({
      path: lockPath,
      isPidAlive,
      uniqueSuffix: () => env.uuid(),
      now: () => env.now(),
    });

    this.maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
    this.pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  }

  /** Undefined when maxWaitMs passed; the caller then runs without a turn. */
  async take(): Promise<DriverLock | undefined> {
    const owner = { pid: this.options.pid, startedAt: this.options.env.now().toISOString() };

    for (let waitedMs = 0; ; waitedMs += this.pollMs) {
      const turn = this.lock.acquire(owner);
      if (turn !== undefined || waitedMs >= this.maxWaitMs) {
        return turn;
      }
      if (waitedMs === 0) {
        this.options.onWait(this.options.lockPath);
      }

      await this.nextPoll();
    }
  }

  private nextPoll(): Promise<void> {
    return new Promise(resolve => {
      this.options.timers.schedule(this.pollMs, resolve);
    });
  }
}
