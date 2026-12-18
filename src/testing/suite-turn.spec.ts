import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { ManualTimerScheduler } from './manual-timer-scheduler.js';
import { SettableClockEnv } from './settable-clock-env.js';
import { SuiteTurn } from './suite-turn.js';

const POLL_MS = 500;
const MAX_WAIT_MS = 1000;

/** Test runs that take turns on one lock in a temp dir, over virtual time. */
class TurnQueue {
  readonly dead = new Set<number>();
  readonly lockPath: string;

  readonly onWait = vi.fn();
  readonly onWaitEnd = vi.fn();
  get failedTries(): number {
    return this.timers.scheduledCount;
  }

  private readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-turn-'));
  private readonly env = new SettableClockEnv(new Date('2026-01-01T00:00:00.000Z'));
  private readonly timers = new ManualTimerScheduler();

  constructor() {
    this.lockPath = path.join(this.dir, 'test-turn.lock');

    onTestFinished(() => {
      fs.rmSync(this.dir, { recursive: true, force: true });
    });
  }

  /** Fires the waiting run's poll, so it tries again; `elapsedMs` above the interval makes the timer late. */
  retry(elapsedMs = POLL_MS): void {
    this.env.setNow(new Date(this.env.now().getTime() + elapsedMs));
    this.timers.advance(POLL_MS);
  }

  run(pid: number): SuiteTurn {
    return new SuiteTurn({
      lockPath: this.lockPath,
      pid,
      isPidAlive: candidate => !this.dead.has(candidate),
      env: this.env,
      timers: this.timers,
      pollMs: POLL_MS,
      maxWaitMs: MAX_WAIT_MS,
      onWait: this.onWait,
      onWaitEnd: this.onWaitEnd,
    });
  }
}

/** Resolves once the waiting run has tried and failed `count` times. */
async function triesFailed(queue: TurnQueue, count: number): Promise<void> {
  await vi.waitFor(() => {
    expect(queue.failedTries).toBe(count);
  });
}

describe('SuiteTurn', () => {
  it('a second run waits until the first releases', async () => {
    const queue = new TurnQueue();
    const first = await queue.run(1).take();
    const settled = vi.fn();
    const second = queue.run(2).take().finally(settled);

    queue.retry();
    await triesFailed(queue, 2);
    expect(settled).not.toHaveBeenCalled();

    first?.release();
    queue.retry();

    await expect(second).resolves.toBeDefined();
    expect(JSON.parse(fs.readFileSync(queue.lockPath, 'utf8'))).toMatchObject({ pid: 2 });
  });

  it('takes over the turn of a dead process', async () => {
    const queue = new TurnQueue();
    await queue.run(1).take();
    queue.dead.add(1);

    const second = await queue.run(2).take();

    expect(second).toBeDefined();
    expect(queue.onWait).not.toHaveBeenCalled();
  });

  it('returns undefined after maxWaitMs', async () => {
    const queue = new TurnQueue();
    await queue.run(1).take();

    const second = queue.run(2).take();
    queue.retry();
    await triesFailed(queue, 2);
    queue.retry();

    await expect(second).resolves.toBeUndefined();
    expect(queue.onWaitEnd).toHaveBeenCalledExactlyOnceWith({ waitMs: 1000, acquired: false });
    expect(JSON.parse(fs.readFileSync(queue.lockPath, 'utf8'))).toMatchObject({ pid: 1 });
  });

  it('counts a late timer toward maxWaitMs', async () => {
    const queue = new TurnQueue();
    await queue.run(1).take();

    const second = queue.run(2).take();
    queue.retry(MAX_WAIT_MS);

    await expect(second).resolves.toBeUndefined();
    expect(JSON.parse(fs.readFileSync(queue.lockPath, 'utf8'))).toMatchObject({ pid: 1 });
  });

  it('announces the wait once', async () => {
    const queue = new TurnQueue();
    const first = await queue.run(1).take();
    expect(queue.onWait).not.toHaveBeenCalled();

    const second = queue.run(2).take();
    queue.retry();
    await triesFailed(queue, 2);
    first?.release();
    queue.retry();
    await second;

    expect(queue.onWait).toHaveBeenCalledExactlyOnceWith(queue.lockPath, 1);
    expect(queue.onWaitEnd).toHaveBeenCalledExactlyOnceWith({ waitMs: 1000, acquired: true });
  });
});
