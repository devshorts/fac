import { type FSWatcher, watch } from 'node:fs';

import type { ScheduledTimer, TimerScheduler } from '../../env/timer-scheduler.js';

const RESCAN_MS = 1000;

export type LogWake = 'changed' | 'rescan';

export class LogChanges {
  private pending: LogWake | undefined;
  private rescan: ScheduledTimer | undefined;
  private wake: ((reason: LogWake) => void) | undefined;
  private readonly watchers = new Map<string, FSWatcher>();

  constructor(private readonly timers: TimerScheduler) {}

  close(): void {
    this.rescan?.cancel();
    this.rescan = undefined;
    this.pending = undefined;
    this.wake?.('rescan');
    this.wake = undefined;

    for (const watcher of this.watchers.values()) {
      watcher.close();
    }
    this.watchers.clear();
  }

  /** The rescan deadline stays fixed across file changes. */
  next(files: readonly string[]): Promise<LogWake> {
    if (this.wake !== undefined) {
      throw new Error('LogChanges.next() is already in progress');
    }
    const current = new Set(files);

    for (const file of this.watchers.keys()) {
      if (!current.has(file)) {
        this.forget(file);
      }
    }

    for (const file of current) {
      this.observe(file);
    }

    return new Promise(resolve => {
      this.wake = resolve;

      this.rescan ??= this.timers.schedule(RESCAN_MS, () => {
        this.rescan = undefined;
        this.signal('rescan');
      });

      if (this.pending !== undefined) {
        this.signal(this.pending);
        this.pending = undefined;
      }
    });
  }

  private forget(file: string): void {
    this.watchers.get(file)?.close();
    this.watchers.delete(file);
  }

  private observe(file: string): void {
    if (this.watchers.has(file)) {
      return;
    }

    try {
      const watcher = watch(file, event => {
        if (this.watchers.get(file) !== watcher) {
          return;
        }
        if (event === 'rename') {
          this.forget(file);
        }
        this.signal('changed');
      });

      this.watchers.set(file, watcher);

      watcher.on('error', () => {
        if (this.watchers.get(file) === watcher) {
          this.forget(file);
        }
      });
    } catch (error) {
      if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')) {
        throw error;
      }
    }
  }

  private signal(reason: LogWake): void {
    const wake = this.wake;
    this.wake = undefined;
    if (wake === undefined) {
      if (this.pending !== 'rescan') {
        this.pending = reason;
      }
    } else {
      wake(reason);
    }
  }
}
