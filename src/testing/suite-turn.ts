import type { RuntimeEnv } from '../env/runtime-env.js';
import type { TimerScheduler } from '../env/timer-scheduler.js';
import type { DriverLock } from '../tasks/task-store.js';

import { pollUntil } from '../env/poll-until.js';
import { type LockContent, LockContentSchema, PidLockFile, type PidProbe } from '../tasks/pid-lock-file.js';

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
  private readonly lock: PidLockFile<LockContent>;
  private readonly maxWaitMs: number;
  private readonly pollMs: number;

  constructor(private readonly options: SuiteTurnOptions) {
    const { env, isPidAlive, lockPath } = options;

    this.lock = new PidLockFile({
      path: lockPath,
      schema: LockContentSchema,
      isOwnerAlive: owner => isPidAlive(owner.pid),
      uniqueSuffix: () => env.uuid(),
      now: () => env.now(),
    });

    this.maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
    this.pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  }

  /** Undefined when maxWaitMs passed; the caller then runs without a turn. */
  async take(): Promise<DriverLock | undefined> {
    const { env, lockPath, onWait, pid, timers } = this.options;
    const owner = { pid, startedAt: env.now().toISOString() };
    let turn: DriverLock | undefined;
    let announced = false;

    const takeLock = (): boolean => {
      turn = this.lock.acquire(owner);
      if (turn === undefined && !announced) {
        announced = true;
        onWait(lockPath);
      }

      return turn !== undefined;
    };

    await pollUntil({ env, timers }, { until: takeLock, everyMs: this.pollMs, timeoutMs: this.maxWaitMs });

    return turn;
  }
}
