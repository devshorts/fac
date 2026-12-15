import type { RuntimeEnv } from '../env/runtime-env.js';
import type { WebHost } from '../web/web-host.js';

import { SettableClockEnv } from './settable-clock-env.js';

export interface RecordingWebHostOptions {
  assetsDir: string;
  /** Default: every pid is alive. */
  isPidAlive?: (pid: number) => boolean;
  /** When set, openUrl throws an Error with this message after recording the URL. */
  openFailure?: string;
}

/** A WebHost that records opened URLs and stops when the test calls stop(). */
export class RecordingWebHost implements WebHost {
  readonly assetsDir: string;
  readonly env: RuntimeEnv = new SettableClockEnv(new Date('2026-01-01T00:00:00.000Z'));
  readonly isPidAlive: (pid: number) => boolean;
  readonly opened: string[] = [];
  readonly pid = 900_001;
  /** Resolves once the session waits for the stop signal. */
  readonly waiting: Promise<void>;
  /** How many times the session called untilStopped. */
  get waits(): number {
    return this.waitCount;
  }

  private readonly stopped: Promise<void>;
  private waitCount = 0;
  constructor(private readonly options: RecordingWebHostOptions) {
    this.assetsDir = options.assetsDir;
    this.isPidAlive = options.isPidAlive ?? (() => true);
    this.waiting = new Promise(resolve => (this.markWaiting = resolve));
    this.stopped = new Promise(resolve => (this.stopSignal = resolve));
  }

  openUrl(url: string): void {
    this.opened.push(url);
    if (this.options.openFailure !== undefined) {
      throw new Error(this.options.openFailure);
    }
  }

  /** Sends the stop signal, as Ctrl-C would. */
  stop(): void {
    this.stopSignal();
  }

  untilStopped(): Promise<void> {
    this.waitCount += 1;
    this.markWaiting();

    return this.stopped;
  }

  private markWaiting: () => void = () => undefined;

  private stopSignal: () => void = () => undefined;
}
