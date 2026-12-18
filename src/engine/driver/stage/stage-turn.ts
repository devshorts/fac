import { z } from 'zod';

import type { RuntimeEnv } from '../../../env/runtime-env.js';
import type { TimerScheduler } from '../../../env/timer-scheduler.js';
import type { FactoryPaths } from '../../../paths/factory-paths.js';
import type { DriverLock } from '../../../tasks/task-store.js';

import { pollUntil } from '../../../env/poll-until.js';
import { processStartedAt } from '../../../process/process-start-time.js';
import {
  type LockContent,
  LockContentSchema,
  PidLockFile,
  type PidProbe,
  probePid,
} from '../../../tasks/pid-lock-file.js';

const RETRY_MS = 1000;

const TurnHolderSchema = LockContentSchema.extend({ taskId: z.string() });

type TurnHolder = z.infer<typeof TurnHolderSchema>;

export interface StageTurnDeps {
  paths: FactoryPaths;
  env: RuntimeEnv;
  timers: TimerScheduler;
  /** Default process.pid. */
  pid?: number;
  /** Default probePid. */
  isPidAlive?: PidProbe;
  /** Default processStartedAt. */
  startedAt?: (pid: number) => Date | undefined;
}

export interface TurnWait {
  /** Checked before every attempt; true ends the wait without a turn. */
  giveUp: () => boolean;
  /** Called when an attempt first finds the turn taken, and again when the holder changes. undefined: holder unknown. */
  onWait: (holderTaskId: string | undefined) => void;
}

/**
 * Lets one task at a time run a stage. The turn is a lock file that names its driver, so the turn of a driver that died
 * is free. Waiting tasks have no order.
 */
export class StageTurn {
  private readonly isPidAlive: PidProbe;
  private readonly pid: number;
  private readonly startedAt: (pid: number) => Date | undefined;

  constructor(private readonly deps: StageTurnDeps) {
    this.isPidAlive = deps.isPidAlive ?? probePid;
    this.pid = deps.pid ?? process.pid;
    this.startedAt = deps.startedAt ?? processStartedAt;
  }

  /** Tries every 1000 ms. undefined when giveUp() ended the wait. */
  async take(input: { stage: string; taskId: string }, wait: TurnWait): Promise<DriverLock | undefined> {
    const { env, timers } = this.deps;
    const lock = this.lockFile(input.stage);
    let turn: DriverLock | undefined;
    let waitsFor: { holder: string | undefined } | undefined;

    const tryTake = (): boolean => {
      if (wait.giveUp()) {
        return true;
      }
      turn = lock.acquire({ pid: this.pid, startedAt: env.now().toISOString(), taskId: input.taskId });
      if (turn !== undefined) {
        return true;
      }

      const holder = lock.owner()?.taskId;
      if (waitsFor === undefined || waitsFor.holder !== holder) {
        waitsFor = { holder };
        wait.onWait(holder);
      }

      return false;
    };

    await pollUntil({ env, timers }, { until: tryTake, everyMs: RETRY_MS, timeoutMs: Number.POSITIVE_INFINITY });

    return turn;
  }

  /** A pid whose process started after the turn was taken was reused, after a reboot or a pid wrap. */
  private isOwnerAlive(owner: LockContent): boolean {
    if (!this.isPidAlive(owner.pid)) {
      return false;
    }
    const processStart = this.startedAt(owner.pid);

    return processStart === undefined || processStart.getTime() <= Date.parse(owner.startedAt);
  }

  private lockFile(stage: string): PidLockFile<TurnHolder> {
    return new PidLockFile({
      path: this.deps.paths.turnLockFile(stage),
      schema: TurnHolderSchema,
      isOwnerAlive: owner => this.isOwnerAlive(owner),
      uniqueSuffix: () => this.deps.env.uuid(),
      now: () => this.deps.env.now(),
    });
  }
}
