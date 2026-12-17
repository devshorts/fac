import type { RuntimeEnv } from '../env/runtime-env.js';
import type { TimerScheduler } from '../env/timer-scheduler.js';
import type { FactoryError } from './errors.js';

const DRIVER_POLL_MS = 100;

export interface DriverWaitDeps {
  env: RuntimeEnv;
  timers: TimerScheduler;
}

export interface DriverWait {
  /** Checked at once and then every 100 ms. */
  until: () => boolean;
  timeoutMs: number;
  timeoutError: () => FactoryError;
}

/** Resolves once `until` holds; throws `timeoutError` when it still does not after `timeoutMs`. */
export async function waitForDriver({ env, timers }: DriverWaitDeps, wait: DriverWait): Promise<void> {
  const deadline = env.now().getTime() + wait.timeoutMs;

  while (!wait.until()) {
    if (env.now().getTime() >= deadline) {
      throw wait.timeoutError();
    }
    await nextPoll(timers);
  }
}

/** Resolves once `until` holds, however long that takes; checks at once and then every 100 ms. */
export async function pollUntil(timers: TimerScheduler, until: () => boolean): Promise<void> {
  while (!until()) {
    await nextPoll(timers);
  }
}

function nextPoll(timers: TimerScheduler): Promise<void> {
  return new Promise<void>(resolve => timers.schedule(DRIVER_POLL_MS, resolve));
}
