import { describe, expect, it } from 'vitest';

import { ManualTimerScheduler } from '../testing/manual-timer-scheduler.js';
import { SettableClockEnv } from '../testing/settable-clock-env.js';
import { pollUntil } from './poll-until.js';

const START = Date.parse('2026-01-01T00:00:00.000Z');
const EVERY_MS = 250;
const TIMEOUT_MS = 1000;

class PollFixture {
  readonly env = new SettableClockEnv(new Date(START));
  met = false;
  readonly timers = new ManualTimerScheduler();

  /** Moves the clock to `elapsedMs` after the start, fires the pending poll and lets the loop check again. */
  async pollAt(elapsedMs: number): Promise<void> {
    this.env.setNow(new Date(START + elapsedMs));
    this.timers.advance(EVERY_MS);
    await Promise.resolve();
  }

  start(): Promise<boolean> {
    return pollUntil(
      { env: this.env, timers: this.timers },
      { until: () => this.met, everyMs: EVERY_MS, timeoutMs: TIMEOUT_MS }
    );
  }
}

describe('pollUntil', () => {
  it('returns true without a timer when the condition holds', async () => {
    const f = new PollFixture();
    f.met = true;

    await expect(f.start()).resolves.toBe(true);

    expect(f.timers.scheduledCount).toBe(0);
  });

  it('checks again after every interval', async () => {
    const f = new PollFixture();

    const polling = f.start();
    await f.pollAt(EVERY_MS);
    expect(f.timers.scheduledCount).toBe(2);
    f.met = true;
    await f.pollAt(2 * EVERY_MS);

    await expect(polling).resolves.toBe(true);
    expect(f.timers.scheduledCount).toBe(2);
    expect(f.timers.pendingCount).toBe(0);
  });

  it('returns false at the deadline', async () => {
    const f = new PollFixture();

    const polling = f.start();
    await f.pollAt(TIMEOUT_MS - 1);
    expect(f.timers.pendingCount).toBe(1);
    await f.pollAt(TIMEOUT_MS);

    await expect(polling).resolves.toBe(false);
  });

  it('accepts a condition that holds at the deadline', async () => {
    const f = new PollFixture();

    const polling = f.start();
    f.met = true;
    await f.pollAt(TIMEOUT_MS);

    await expect(polling).resolves.toBe(true);
  });

  it('measures the limit by the clock when a timer fires late', async () => {
    const f = new PollFixture();

    const polling = f.start();
    await f.pollAt(5 * TIMEOUT_MS);

    await expect(polling).resolves.toBe(false);
    expect(f.timers.scheduledCount).toBe(1);
  });
});
