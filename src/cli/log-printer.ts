import path from 'node:path';

import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { CliIo } from './cli-context.js';

import { RunLogReader } from '../logs/run-log-reader.js';
import { RESTING_STATUSES, type RunRecord } from '../tasks/task-state.js';
import { runModelLabel } from '../views/run-model-label.js';

export interface LogPrinterOptions {
  readonly io: CliIo;
  /** Print raw JSONL lines instead of the runner's formatted view. */
  readonly raw: boolean;
}

interface FollowedRun {
  readonly run: RunRecord;
  /** Undefined for a skipped run, which has no log. */
  readonly reader: RunLogReader | undefined;
  offset: number;
}

const FOLLOW_POLL_MS = 1000;

/** Prints the latest run log of a task, once or by polling until the task rests. */
export class LogPrinter {
  private current: FollowedRun | undefined;

  constructor(
    private readonly app: FactoryAppApi,
    private readonly taskId: string,
    private readonly options: LogPrinterOptions
  ) {}

  async follow(sleep: (ms: number) => Promise<void>): Promise<void> {
    for (;;) {
      const view = this.app.getTask(this.taskId);
      const printed = this.step(view);
      if (printed === 0 && isSettled(view)) {
        this.options.io.out(`-- ${this.taskId} is ${view.task.status}${view.task.note ? `: ${view.task.note}` : ''}`);

        return;
      }
      await sleep(FOLLOW_POLL_MS);
    }
  }

  printLatest(): void {
    const view = this.app.getTask(this.taskId);
    if (view.lastRun === undefined) {
      this.options.io.out(`${this.taskId} has no runs yet.`);

      return;
    }
    this.switchTo(view.lastRun);
    this.drain();
  }

  private drain(): number {
    const current = this.current;
    if (current?.reader === undefined) {
      return 0;
    }
    const chunk = current.reader.readFrom(current.offset);
    current.offset = chunk.nextOffset;
    const lines = chunk.lines.map(raw => this.render(current.run, raw)).filter(line => line !== undefined);

    lines.forEach(line => {
      this.options.io.out(line);
    });

    return chunk.lines.length;
  }

  private render(run: RunRecord, raw: string): string | undefined {
    return this.options.raw ? raw : this.app.formatLogLine(run, raw);
  }

  private step(view: TaskView): number {
    let printed = this.drain();
    const latest = view.lastRun;
    if (latest !== undefined && latest.runId !== this.current?.run.runId) {
      this.switchTo(latest);
      printed += this.drain();
    }

    return printed;
  }

  private switchTo(run: RunRecord): void {
    const reader =
      run.logPath === undefined
        ? undefined
        : new RunLogReader(path.join(this.app.paths.taskDir(this.taskId), run.logPath));

    this.current = { run, reader, offset: 0 };
    const reason = run.skipReason === undefined ? '' : `: ${run.skipReason}`;
    const label = runModelLabel(run);
    const model = label === undefined ? '' : `, model ${label}`;

    this.options.io.out(
      `== ${run.stage} (${run.kind}${run.persona ? ` ${run.persona}` : ''}) run ${run.runId}${model}${reason}`
    );
  }
}

function isSettled(view: TaskView): boolean {
  return !view.driverAlive && RESTING_STATUSES.has(view.task.status);
}
