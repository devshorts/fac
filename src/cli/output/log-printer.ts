import path from 'node:path';

import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import type { CliIo } from '../cli-context.js';
import type { LogWake } from './log-changes.js';

import { RunLogReader } from '../../logs/run-log-reader.js';
import { latestRuns } from '../../tasks/latest-round.js';
import { runAgentLabel } from '../../tasks/run-agent.js';
import { isQueued, RESTING_STATUSES, type RunRecord } from '../../tasks/task-state.js';
import { brainstormNote } from '../../views/brainstorm-text.js';
import { runModelLabel } from '../../views/run-model-label.js';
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

/** Stop following if a message stays queued without an agent for this many consecutive rescans. */
const MAX_WAITING_RESCANS = 10;

type NextChange = (files: readonly string[]) => Promise<LogWake>;

/**
 * Prints the latest runs once or follows them until the task stops running.
 * For queued tasks, follow stops when the brief update ends.
 * A header names the run whenever the output switches to another one.
 */
export class LogPrinter {
  /**
   * By run id, in the order first seen. No run leaves: one that its round replaced may still grow, and a round can become
   * the latest again.
   */
  private readonly followed = new Map<string, FollowedRun>();
  /** Run id of the last header printed. */
  private headed: string | undefined;

  constructor(
    private readonly app: FactoryAppApi,
    private readonly taskId: string,
    private readonly options: LogPrinterOptions
  ) {}

  follow(nextChange: NextChange): Promise<void> {
    const { task, briefChat } = this.app.getTask(this.taskId);

    return isQueued(task) && briefChat !== undefined ? this.followBriefUpdate(nextChange) : this.followTask(nextChange);
  }

  printLatest(): void {
    const view = this.app.getTask(this.taskId);
    const runs = latestRuns(view.task.runs);
    const latest = runs.length > 0 ? runs : lastBriefRun(view);
    if (latest.length === 0) {
      this.options.io.out(`${this.taskId} has no runs yet.`);

      return;
    }
    this.step(latest);
  }

  /** Prints the new lines of the run and returns how many raw lines it read. */
  private drain(followed: FollowedRun): number {
    const { run, reader } = followed;
    if (reader === undefined) {
      return 0;
    }
    const chunk = reader.readFrom(followed.offset);
    followed.offset = chunk.nextOffset;
    const lines = chunk.lines.map(raw => this.render(run, raw)).filter(line => line !== undefined);
    if (lines.length > 0 && this.headed !== run.runId) {
      this.printHeader(run);
    }

    lines.forEach(line => {
      this.options.io.out(line);
    });

    return chunk.lines.length;
  }

  /** Ends with the update even when the task starts right after it, so the reply is the last thing printed. */
  private async followBriefUpdate(nextChange: NextChange): Promise<void> {
    let waitingRescans = 0;

    while (waitingRescans < MAX_WAITING_RESCANS && !this.options.io.isOutClosed()) {
      const view = this.app.getTask(this.taskId);
      const { briefChat } = view;
      const printed = this.step(lastBriefRun(view));
      const status = briefChat?.status ?? 'idle';
      if (printed === 0 && (status === 'idle' || status === 'failed')) {
        this.options.io.out(`-- ${briefUpdateResult(this.taskId, briefChat)}`);

        return;
      }
      const reason = await nextChange(this.watchPaths(lastBriefRun(view)));
      if (status !== 'waiting') {
        waitingRescans = 0;
      } else if (reason === 'rescan') {
        waitingRescans += 1;
      }
    }

    const { paths } = this.app;
    const log = path.relative(paths.repoRoot, paths.driverLogFile(this.taskId));
    this.options.io.out(`-- ${this.taskId}: no agent has read the message yet; see ${log}`);
  }

  private async followTask(nextChange: NextChange): Promise<void> {
    while (!this.options.io.isOutClosed()) {
      const view = this.app.getTask(this.taskId);
      const printed = this.step(latestRuns(view.task.runs));
      if (printed === 0 && isSettled(view)) {
        const note = brainstormNote(view.task) ?? view.task.note;
        this.options.io.out(`-- ${this.taskId} is ${view.task.status}${note ? `: ${note}` : ''}`);

        return;
      }
      await nextChange(this.watchPaths(latestRuns(view.task.runs)));
    }
  }

  private printHeader(run: RunRecord): void {
    this.headed = run.runId;
    const reason = run.skipReason === undefined ? '' : `: ${run.skipReason}`;
    const label = runModelLabel(run);
    const model = label === undefined ? '' : `, model ${label}`;
    const agent = runAgentLabel(run);

    this.options.io.out(`== ${run.stage} (${run.kind}${agent ? ` ${agent}` : ''}) run ${run.runId}${model}${reason}`);
  }

  private render(run: RunRecord, raw: string): string | undefined {
    return this.options.raw ? raw : this.app.formatLogLine(run, raw);
  }

  private runLogFile(run: RunRecord): string | undefined {
    return run.logPath === undefined ? undefined : path.join(this.app.paths.taskDir(this.taskId), run.logPath);
  }

  private startFollowing(run: RunRecord): FollowedRun {
    const file = this.runLogFile(run);
    const reader = file === undefined ? undefined : new RunLogReader(file);

    const followed = { run, reader, offset: 0 };
    this.followed.set(run.runId, followed);

    return followed;
  }

  /** Prints what the followed runs wrote since the last step, then starts on the new ones; returns the raw lines read. */
  private step(latest: readonly RunRecord[]): number {
    let read = 0;

    for (const followed of this.followed.values()) {
      read += this.drain(followed);
    }

    for (const run of latest.filter(({ runId }) => !this.followed.has(runId))) {
      this.printHeader(run);
      read += this.drain(this.startFollowing(run));
    }

    return read;
  }

  private watchPaths(runs: readonly RunRecord[]): string[] {
    const { paths } = this.app;

    return [
      paths.stateFile(this.taskId),
      paths.inboxFile(this.taskId),
      ...runs.flatMap(run => this.runLogFile(run) ?? []),
    ];
  }
}

function lastBriefRun({ briefChat }: TaskView): RunRecord[] {
  return briefChat?.runs.slice(-1) ?? [];
}

function isSettled(view: TaskView): boolean {
  return !view.driverAlive && RESTING_STATUSES.has(view.task.status);
}
