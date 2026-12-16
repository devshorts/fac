import type { ScheduledTimer, TimerScheduler } from '../../env/timer-scheduler.js';

interface ReadPollOptions {
  readonly timers: TimerScheduler;
  readonly read: () => Promise<void>;
  /** Milliseconds from the end of a read to the next one; undefined reads once. */
  readonly repeatMs: number | undefined;
  /** True while any read is in flight; a repeated read then waits for the next turn. */
  readonly busy: () => boolean;
}

/** One read, then one `repeatMs` after each read ends, until stopped. */
export class ReadPoll {
  private stopped = false;
  private timer: ScheduledTimer | undefined;

  constructor(private readonly options: ReadPollOptions) {}

  /** Reads before it returns when delayMs is 0. */
  start(delayMs: number): void {
    if (delayMs === 0) {
      void this.readThenRepeat();

      return;
    }
    this.timer = this.options.timers.schedule(delayMs, () => void this.readThenRepeat());
  }

  stop(): void {
    this.stopped = true;
    this.timer?.cancel();
  }

  private async readThenRepeat(): Promise<void> {
    await this.options.read();
    this.scheduleRepeat();
  }

  private scheduleRepeat(): void {
    const { timers, busy, repeatMs } = this.options;
    if (this.stopped || repeatMs === undefined) {
      return;
    }

    this.timer = timers.schedule(repeatMs, () => {
      if (busy()) {
        this.scheduleRepeat();
      } else {
        void this.readThenRepeat();
      }
    });
  }
}
