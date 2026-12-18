import type { ScheduledTimer, TimerScheduler } from '../env/timer-scheduler.js';

export class ImmediateTimerScheduler implements TimerScheduler {
  readonly delays: number[] = [];

  schedule(ms: number, callback: () => void): ScheduledTimer {
    this.delays.push(ms);
    const timer = setImmediate(callback);

    return {
      cancel: () => {
        clearImmediate(timer);
      },
    };
  }
}
