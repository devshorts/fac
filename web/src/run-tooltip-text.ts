import { format, isSameDay } from 'date-fns';

import type { RunRecord } from '../../src/tasks/task-state.js';
import type { RunCause, RunExplanation, RunOutcome } from '../../src/views/run-explanations.js';

import { runAgentLabel } from '../../src/tasks/run-agent.js';
import { formatDuration } from '../../src/views/duration-label.js';
import { costLabel, reportedTokensLabel } from '../../src/views/task-stats.js';

const TIME = 'HH:mm:ss';
const DAY_AND_TIME = `MMM d, ${TIME}`;

export const OUTCOME_LABELS: Readonly<Record<RunOutcome, string>> = {
  conflict: 'rebase conflict',
  error: 'error',
  failed: 'failed',
  passed: 'passed',
  running: 'still running',
  skipped: 'skipped',
  stopped: 'stopped',
};

/** A line of the tooltip; a label names what the text is about. */
export interface TooltipLine {
  readonly label?: string;
  readonly text: string;
}

export interface TimedRunRecord {
  readonly run: RunRecord;
  readonly durationMs: number;
}

function timeLine({ run, durationMs }: TimedRunRecord, { outcome }: RunExplanation): string {
  const start = new Date(run.startedAt);
  const started = format(start, DAY_AND_TIME);
  if (outcome === 'running') {
    return `${started}, ${formatDuration(durationMs)} so far`;
  }
  if (run.endedAt === undefined) {
    return `started ${started}`;
  }
  const end = new Date(run.endedAt);

  return `${started} to ${format(end, isSameDay(start, end) ? TIME : DAY_AND_TIME)}, ${formatDuration(durationMs)}`;
}

function joined(parts: readonly (string | undefined)[]): TooltipLine[] {
  const known = parts.filter(part => part !== undefined);

  return known.length === 0 ? [] : [{ text: known.join(', ') }];
}

function agentLine(run: RunRecord): TooltipLine[] {
  const { runner, model, effort } = run;

  return joined([runAgentLabel(run), runner, model, effort === undefined ? undefined : `${effort} effort`]);
}

function usageLine(run: RunRecord): TooltipLine[] {
  return joined([run.costUsd === undefined ? undefined : costLabel(run.costUsd), reportedTokensLabel(run)]);
}

function withDetail(text: string, detail: string | undefined): string {
  return detail === undefined ? text : `${text}: ${detail}`;
}

function causeText(cause: RunCause): string {
  switch (cause.kind) {
    case 'conflict-fix':
      return withDetail(
        `conflict fix, sent back by ${cause.stage}`,
        cause.files.length === 0 ? undefined : cause.files.join(', ')
      );
    case 'escalation':
      return withDetail('escalation step after a failure', cause.reason);
    case 'first':
      return 'first run';
    case 'follows':
      return `the task came back from ${cause.stage}`;
    case 'message':
      return withDetail('a message from a person', cause.text);
    case 'reply':
      return withDetail('a reply from a person', cause.text);
    case 'resume':
      return cause.from === undefined ? 'resumed' : `resumed from ${cause.from}`;
    case 'retry':
      return withDetail(`ran again after a run that ${RETRY_LABELS[cause.after]}`, cause.reason);
    case 'sent-back':
      return [
        withDetail(`sent back by ${cause.stage}`, cause.reason),
        ...(cause.escalatedAfter === undefined ? [] : [`escalation step for ${cause.escalatedAfter} failures`]),
        ...cause.findings,
      ].join('\n');
  }
}

const RETRY_LABELS: Readonly<Record<RunOutcome, string>> = {
  conflict: 'hit a rebase conflict',
  error: 'ended in an error',
  failed: 'failed',
  passed: 'passed',
  running: 'is still running',
  skipped: 'was skipped',
  stopped: 'stopped',
};

/** What one run did and why, one fact per line; what fac did not record has no line. */
export function runTooltipLines(timed: TimedRunRecord, explanation: RunExplanation): TooltipLine[] {
  const { run } = timed;
  const { cause, reason } = explanation;

  return [
    { text: timeLine(timed, explanation) },
    ...agentLine(run),
    ...usageLine(run),
    ...(cause === undefined ? [] : [{ label: 'Why it ran', text: causeText(cause) }]),
    ...(reason === undefined ? [] : [{ label: 'Why it failed', text: reason }]),
    ...(run.note === undefined ? [] : [{ label: 'Note', text: run.note }]),
  ];
}

/** When a stage was skipped and why. */
export function skipTooltipLine({ startedAt }: RunRecord, { reason }: RunExplanation): TooltipLine {
  const at = format(new Date(startedAt), DAY_AND_TIME);

  return reason === undefined ? { text: at } : { label: at, text: reason };
}
