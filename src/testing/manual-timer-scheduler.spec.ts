import { describe, expect, it } from 'vitest';

import { ManualTimerScheduler } from './manual-timer-scheduler.js';

describe('ManualTimerScheduler', () => {
  it('fires due timers in due order and leaves later ones pending', () => {
    const scheduler = new ManualTimerScheduler();
    const fired: string[] = [];

    scheduler.schedule(300, () => fired.push('late'));
    scheduler.schedule(200, () => fired.push('second'));
    scheduler.schedule(100, () => fired.push('first'));
    scheduler.advance(250);

    expect(fired).toEqual(['first', 'second']);
    expect(scheduler.scheduledCount).toBe(3);
    expect(scheduler.pendingCount).toBe(1);
  });

  it('keeps time across advances and fires a timer exactly at its due time', () => {
    const scheduler = new ManualTimerScheduler();
    let fired = false;

    scheduler.schedule(100, () => {
      fired = true;
    });

    scheduler.advance(99);
    const firedEarly = fired;
    scheduler.advance(1);

    expect(firedEarly).toBe(false);
    expect(fired).toBe(true);
    expect(scheduler.pendingCount).toBe(0);
  });

  it('skips cancelled timers', () => {
    const scheduler = new ManualTimerScheduler();
    let fired = false;

    scheduler
      .schedule(10, () => {
        fired = true;
      })
      .cancel();

    scheduler.advance(10);

    expect(fired).toBe(false);
    expect(scheduler.pendingCount).toBe(0);
  });

  it('fires a timer that a callback schedules when it falls inside the same advance', () => {
    const scheduler = new ManualTimerScheduler();
    const fired: string[] = [];

    scheduler.schedule(10, () => {
      fired.push('outer');
      scheduler.schedule(5, () => fired.push('inner'));
    });

    scheduler.advance(20);

    expect(fired).toEqual(['outer', 'inner']);
  });
});
