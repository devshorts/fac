export interface ScheduledTimer {
  cancel(): void;
}

/** One-shot timer source. Injected so tests control when timers fire. */
export interface TimerScheduler {
  /** Runs callback once after delayMs (milliseconds) unless cancelled first. */
  schedule(delayMs: number, callback: () => void): ScheduledTimer;
}

export const systemTimerScheduler: TimerScheduler = {
  schedule(delayMs, callback) {
    const handle = setTimeout(callback, delayMs);

    return {
      cancel: () => {
        clearTimeout(handle);
      },
    };
  },
};

export function waitFor(timers: TimerScheduler, ms: number): Promise<void> {
  return new Promise(resolve => {
    timers.schedule(ms, resolve);
  });
}
