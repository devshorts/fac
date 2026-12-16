import type { ScheduledTimer, TimerScheduler } from '../env/timer-scheduler.js';

interface PendingTimer {
  readonly dueAt: number;
  readonly order: number;
  readonly callback: () => void;
}

/** Virtual-time scheduler: timers fire only when a test calls advance(). */
export class ManualTimerScheduler implements TimerScheduler {
  /** Timers scheduled and neither fired nor cancelled. */
  get pendingCount(): number {
    return this.pending.size;
  }

  /** Count of schedule() calls so far; tests vi.waitFor it to know a line was processed. */
  get scheduledCount(): number {
    return this.scheduled;
  }

  private now = 0;

  private readonly pending = new Set<PendingTimer>();

  private scheduled = 0;

  /** Moves virtual time forward by ms and fires, in due order, every timer due at or before the new time. */
  advance(ms: number): void {
    const target = this.now + ms;

    for (let timer = this.nextDue(target); timer !== undefined; timer = this.nextDue(target)) {
      this.pending.delete(timer);
      this.now = timer.dueAt;
      timer.callback();
    }
    this.now = target;
  }

  schedule(delayMs: number, callback: () => void): ScheduledTimer {
    const timer: PendingTimer = { dueAt: this.now + delayMs, order: this.scheduled, callback };
    this.scheduled += 1;
    this.pending.add(timer);

    return { cancel: () => this.pending.delete(timer) };
  }

  private nextDue(target: number): PendingTimer | undefined {
    const due = [...this.pending].filter(timer => timer.dueAt <= target);

    return due.sort((a, b) => a.dueAt - b.dueAt || a.order - b.order)[0];
  }
}
