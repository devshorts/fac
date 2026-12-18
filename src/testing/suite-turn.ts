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
  onWait: (lockPath: string, ownerPid: number | undefined) => void;
  onWaitEnd: (result: { waitMs: number; acquired: boolean }) => void;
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
    const started = env.now();
    const owner = { pid, startedAt: started.toISOString() };
    let turn: DriverLock | undefined;
    const wait = { announced: false };

    const takeLock = (): boolean => {
      turn = this.lock.acquire(owner);
      if (turn === undefined && !wait.announced) {
        wait.announced = true;
        onWait(lockPath, this.lock.owner()?.pid);
      }

      return turn !== undefined;
    };

    await pollUntil({ env, timers }, { until: takeLock, everyMs: this.pollMs, timeoutMs: this.maxWaitMs });

    if (wait.announced) {
      this.options.onWaitEnd({ waitMs: env.now().getTime() - started.getTime(), acquired: turn !== undefined });
    }

    return turn;
  }
}
