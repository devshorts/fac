import path from 'node:path';

import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import { RunLogReader } from '../../logs/run-log-reader.js';
import { sessionResumeCommandLine } from '../../views/task-labels.js';
import { listTaskFiles } from '../../views/task-files.js';

export const LOG_TAIL_LINES = 15;
const RAW_LINES_SCANNED = 400;

export interface TaskDetailData {
  readonly resumeCommand: string | undefined;
  readonly files: readonly string[];
  readonly logTitle: string;
  readonly logLines: readonly string[];
}

export const EMPTY_DETAIL: TaskDetailData = { resumeCommand: undefined, files: [], logTitle: 'Log', logLines: [] };

function resumeCommand(app: FactoryAppApi, taskId: string): string | undefined {
  try {
    const target = app.resumeTarget(taskId);
    return target === undefined ? undefined : sessionResumeCommandLine(target);
  } catch {
    return undefined;
  }
}

function logTail(app: FactoryAppApi, view: TaskView): string[] {
  const run = view.lastRun;
  if (run === undefined) {
    return [];
  }
  if (run.logPath === undefined) {
    return run.skipReason === undefined ? [] : [`Skipped: ${run.skipReason}`];
  }
  const reader = new RunLogReader(path.join(app.paths.taskDir(view.task.id), run.logPath));
  const formatted = reader.tail(RAW_LINES_SCANNED).map((raw) => app.formatLogLine(run, raw));
  return formatted.filter((line) => line !== undefined).slice(-LOG_TAIL_LINES);
}

/** Reads everything the detail and log panes show for one task. */
export function readTaskDetail(app: FactoryAppApi, view: TaskView): TaskDetailData {
  const run = view.lastRun;
  return {
    resumeCommand: resumeCommand(app, view.task.id),
    files: listTaskFiles(app.paths.taskDir(view.task.id)),
    logTitle: run === undefined ? 'Log' : `Log: ${run.stage} (${run.runId})`,
    logLines: logTail(app, view),
  };
}
