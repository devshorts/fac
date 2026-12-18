import type { FactoryError } from '../errors.js';

import { type PollDeps, pollUntil } from '../../env/poll-until.js';

const DRIVER_POLL_MS = 100;

export interface DriverWait {
  /** Checked at once and then every 100 ms. */
  until: () => boolean;
  timeoutMs: number;
  timeoutError: () => FactoryError;
}

/** Resolves once `until` holds; throws `timeoutError` when it still does not after `timeoutMs`. */
export async function waitForDriver(deps: PollDeps, wait: DriverWait): Promise<void> {
  const { until, timeoutMs } = wait;

  if (!(await pollUntil(deps, { until, everyMs: DRIVER_POLL_MS, timeoutMs }))) {
    throw wait.timeoutError();
  }
}

/** Resolves once `until` holds, however long that takes; checks at once and then every 100 ms. */
export async function waitWithoutTimeout(deps: PollDeps, until: () => boolean): Promise<void> {
  await pollUntil(deps, { until, everyMs: DRIVER_POLL_MS, timeoutMs: Number.POSITIVE_INFINITY });
}
