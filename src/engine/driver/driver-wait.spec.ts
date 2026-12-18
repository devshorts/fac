import { describe, expect, it } from 'vitest';

import { ManualTimerScheduler } from '../../testing/manual-timer-scheduler.js';
import { SettableClockEnv } from '../../testing/settable-clock-env.js';
import { FactoryError } from '../errors.js';
import { waitForDriver, waitWithoutTimeout } from './driver-wait.js';

const START = Date.parse('2026-01-01T00:00:00.000Z');

class WaitFixture {
  readonly env = new SettableClockEnv(new Date(START));
  met = false;
  readonly timers = new ManualTimerScheduler();

  /** Moves the clock to `elapsedMs` after the start, fires the pending poll and lets the loop check again. */
  async pollAt(elapsedMs: number): Promise<void> {
    this.env.setNow(new Date(START + elapsedMs));
    this.timers.advance(100);
    await Promise.resolve();
  }

  wait(): Promise<void> {
    return waitForDriver(
      { env: this.env, timers: this.timers },
      { until: () => this.met, timeoutMs: 1000, timeoutError: () => new FactoryError('too slow') }
    );
  }
}

describe('waitForDriver', () => {
  it('returns without a timer when the condition already holds', async () => {
    const f = new WaitFixture();
    f.met = true;

    await f.wait();

    expect(f.timers.scheduledCount).toBe(0);
  });

  it('checks again every 100 ms until the condition holds', async () => {
    const f = new WaitFixture();

    const waiting = f.wait();
    await f.pollAt(100);
    expect(f.timers.scheduledCount).toBe(2);
    f.met = true;
    await f.pollAt(200);
    await waiting;

    expect(f.timers.pendingCount).toBe(0);
  });

  it('throws the timeout error once the deadline passes', async () => {
    const f = new WaitFixture();

    const waiting = f.wait();
    f.env.setNow(new Date(START + 1000));
    f.timers.advance(100);

    await expect(waiting).rejects.toThrow(new FactoryError('too slow'));
  });

  it('accepts a condition that holds at the deadline', async () => {
    const f = new WaitFixture();

    const waiting = f.wait();
    f.met = true;
    f.env.setNow(new Date(START + 1000));
    f.timers.advance(100);

    await expect(waiting).resolves.toBeUndefined();
  });
});

describe('waitWithoutTimeout', () => {
  it('returns without a timer when the condition already holds', async () => {
    const f = new WaitFixture();

    await waitWithoutTimeout({ env: f.env, timers: f.timers }, () => true);

    expect(f.timers.scheduledCount).toBe(0);
  });

  it('checks every 100 ms with no deadline', async () => {
    const f = new WaitFixture();

    const polling = waitWithoutTimeout({ env: f.env, timers: f.timers }, () => f.met);
    await f.pollAt(100);
    await f.pollAt(24 * 60 * 60 * 1000);
    expect(f.timers.scheduledCount).toBe(3);
    f.met = true;
    await f.pollAt(24 * 60 * 60 * 1000 + 100);
    await polling;

    expect(f.timers.pendingCount).toBe(0);
  });
});
