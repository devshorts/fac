import path from 'node:path';

import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { CliIo } from './cli-context.js';

import { RunLogReader } from '../logs/run-log-reader.js';
import { isQueued, RESTING_STATUSES, type RunRecord } from '../tasks/task-state.js';
import { runModelLabel } from '../views/run-model-label.js';
import { briefUpdateResult } from './brief-chat-text.js';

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
/** Polls in a row that find a message waiting and no agent at work before follow gives up. */
const MAX_WAITING_POLLS = 10;

type Sleep = (ms: number) => Promise<void>;

/** Prints the latest run log of a task, once or by polling until the task, or the brief update of a queued one, ends. */
export class LogPrinter {
  private current: FollowedRun | undefined;

  constructor(
    private readonly app: FactoryAppApi,
    private readonly taskId: string,
    private readonly options: LogPrinterOptions
  ) {}

  follow(sleep: Sleep): Promise<void> {
    const { task, briefChat } = this.app.getTask(this.taskId);

    return isQueued(task) && briefChat !== undefined ? this.followBriefUpdate(sleep) : this.followTask(sleep);
  }

  printLatest(): void {
    const view = this.app.getTask(this.taskId);
    const latest = view.lastRun ?? view.briefChat?.runs.at(-1);
    if (latest === undefined) {
      this.options.io.out(`${this.taskId} has no runs yet.`);

      return;
    }
    this.switchTo(latest);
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

  /** Ends with the update even when the task starts right after it, so the reply is the last thing printed. */
  private async followBriefUpdate(sleep: Sleep): Promise<void> {
    let waitingPolls = 0;

    while (waitingPolls < MAX_WAITING_POLLS) {
      const { briefChat } = this.app.getTask(this.taskId);
      const printed = this.step(briefChat?.runs.at(-1));
      const status = briefChat?.status ?? 'idle';
      if (printed === 0 && (status === 'idle' || status === 'failed')) {
        this.options.io.out(`-- ${briefUpdateResult(this.taskId, briefChat)}`);

        return;
      }
      waitingPolls = status === 'waiting' ? waitingPolls + 1 : 0;
      await sleep(FOLLOW_POLL_MS);
    }

    const { paths } = this.app;
    const log = path.relative(paths.repoRoot, paths.driverLogFile(this.taskId));
    this.options.io.out(`-- ${this.taskId}: no agent has read the message yet; see ${log}`);
  }

  private async followTask(sleep: Sleep): Promise<void> {
    for (;;) {
      const view = this.app.getTask(this.taskId);
      const printed = this.step(view.lastRun);
      if (printed === 0 && isSettled(view)) {
        this.options.io.out(`-- ${this.taskId} is ${view.task.status}${view.task.note ? `: ${view.task.note}` : ''}`);

        return;
      }
      await sleep(FOLLOW_POLL_MS);
    }
  }

  private render(run: RunRecord, raw: string): string | undefined {
    return this.options.raw ? raw : this.app.formatLogLine(run, raw);
  }

  private step(latest: RunRecord | undefined): number {
    let printed = this.drain();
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
