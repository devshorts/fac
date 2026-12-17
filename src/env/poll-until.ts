import type { RuntimeEnv } from './runtime-env.js';
import type { TimerScheduler } from './timer-scheduler.js';

export interface PollDeps {
  env: RuntimeEnv;
  timers: TimerScheduler;
}

export interface Poll {
  /** Checked at once, then after every interval, and a last time at the deadline. */
  until: () => boolean;
  /** ms between checks. */
  everyMs: number;
  /** ms, measured by env.now(); Infinity polls without a limit. */
  timeoutMs: number;
}

/** True as soon as `until` holds; false when it still does not once timeoutMs has passed. */
export async function pollUntil({ env, timers }: PollDeps, { until, everyMs, timeoutMs }: Poll): Promise<boolean> {
  const deadline = env.now().getTime() + timeoutMs;

  while (!until()) {
    if (env.now().getTime() >= deadline) {
      return false;
    }
    await new Promise<void>(resolve => timers.schedule(everyMs, resolve));
  }

  return true;
}
