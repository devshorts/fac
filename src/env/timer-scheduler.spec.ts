import { describe, expect, it } from 'vitest';

import { systemTimerScheduler } from './timer-scheduler.js';

describe('systemTimerScheduler', () => {
  it('runs the callback after the delay', async () => {
    const fired = await new Promise<boolean>(resolve => {
      systemTimerScheduler.schedule(1, () => {
        resolve(true);
      });
    });

    expect(fired).toBe(true);
  });

  it('does not run a cancelled callback', async () => {
    let fired = false;

    systemTimerScheduler
      .schedule(1, () => {
        fired = true;
      })
      .cancel();

    await new Promise(resolve => setTimeout(resolve, 20));

    expect(fired).toBe(false);
  });
});
