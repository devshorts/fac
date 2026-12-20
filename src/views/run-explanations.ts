import type { InboxEvent, RunRecord } from '../tasks/task-state.js';

import { latestRound } from '../tasks/latest-round.js';
import { NEW_SESSION_NOTE } from '../tasks/new-session-note.js';
import { runAgentLabel } from '../tasks/run-agent.js';
import { sentBackReason } from './sent-back-reason.js';
import { type TimedRun, timedRuns, type TimedRunsInput } from './timed-runs.js';

const FINDINGS_LINES = 8;

/** error: the agent or the setup did not finish its work. conflict: a command reported a rebase conflict. */
export type RunOutcome = 'conflict' | 'error' | 'failed' | 'passed' | 'running' | 'skipped' | 'stopped';

/** Why a run started. Absent optional fields were not recorded. */
export type RunCause =
  | { readonly kind: 'conflict-fix'; readonly stage: string; readonly files: readonly string[] }
  /** The stage failed without a send-back and runs on its next escalation step. */
  | { readonly kind: 'escalation'; readonly reason?: string }
  | { readonly kind: 'first' }
  /** The task came forward to the stage once more. */
  | { readonly kind: 'follows'; readonly stage: string }
  | { readonly kind: 'message'; readonly text?: string }
  | { readonly kind: 'reply'; readonly text: string }
  /** from: the stage the person named. */
  | { readonly kind: 'resume'; readonly from?: string }
  /** The stage ran again and nothing records who asked for it. */
  | { readonly kind: 'retry'; readonly after: RunOutcome; readonly reason?: string }
  | {
      readonly kind: 'sent-back';
      readonly stage: string;
      readonly reason?: string;
      readonly findings: readonly string[];
      /** The escalation step the run launched on, as the failure count that starts it. */
      readonly escalatedAfter?: number;
    };

export interface RunExplanation {
  readonly outcome: RunOutcome;
  /** Why it failed or was skipped. */
  readonly reason?: string;
  /** Absent for a skipped run and for a command around the stage's own work. */
  readonly cause?: RunCause;
}

/** Run id -> explanation. */
export type RunExplanations = Readonly<Record<string, RunExplanation>>;

/** What the log of a failed command says about the failure. */
export interface CommandFailure {
  /** Present only when the command reported a rebase conflict. */
  readonly conflictFiles?: readonly string[];
  /** The reason on its BLOCKED: line. */
  readonly blocked?: string;
  /** Its last line that is not blank. */
  readonly lastLine?: string;
}

/** What the run logs of one task tell beyond its run records. */
export interface RunLogEvidence {
  commandFailure(run: RunRecord): CommandFailure;
  /** The feedback in the run's prompt; undefined when it had none. */
  feedback(run: RunRecord): string | undefined;
  /** The reason on the BLOCKED: line of the agent's final message. */
  blockedReason(run: RunRecord): string | undefined;
}

export interface RunExplanationsInput extends TimedRunsInput {
  readonly events: readonly InboxEvent[];
  readonly logs: RunLogEvidence;
}

type Ending = Pick<RunExplanation, 'outcome' | 'reason'>;

interface EndedRun extends TimedRun {
  readonly ending: Ending;
}

/** Says what each run of a task did and why it started, from what fac recorded. */
export function explainRuns(input: RunExplanationsInput): RunExplanations {
  const runs = timedRuns(input);
  const ended = runs.map(timed => ({ ...timed, ending: endingOf(timed, runs, input) }));
  const causes = runCauses(ended, input);

  const ran = ended.map(({ run, ending }): [string, RunExplanation] => {
    const cause = causes.get(run.runId);

    return [run.runId, { ...ending, ...(cause === undefined ? {} : { cause }) }];
  });

  return Object.fromEntries([...ran, ...skippedRuns(input.view.task.runs)]);
}

function skippedRuns(runs: readonly RunRecord[]): [string, RunExplanation][] {
  return runs
    .filter(({ kind }) => kind === 'skipped')
    .map(({ runId, skipReason }) => [runId, ending('skipped', skipReason)]);
}

function ending(outcome: RunOutcome, reason?: string): Ending {
  return { outcome, ...(reason === undefined ? {} : { reason }) };
}

function endingOf(timed: TimedRun, runs: readonly TimedRun[], input: RunExplanationsInput): Ending {
  const { run, state } = timed;
  if (state === 'running' || state === 'stopped' || wasHalted(timed, input.events)) {
    return ending(state === 'running' ? 'running' : 'stopped');
  }
  if (run.kind !== 'persona') {
    return state === 'failed' ? commandEnding(run, input.logs) : ending('passed');
  }
  if (run.exitCode !== undefined && run.exitCode !== 0) {
    return ending('error', `exited with code ${run.exitCode}`);
  }
  const reason = personaFailure(timed, runs, input);

  return state === 'failed' || reason !== undefined ? ending('failed', reason) : ending('passed');
}

/** A person stopped or cancelled the run, which leaves the exit code of a killed process. */
function wasHalted({ run, startMs, endMs }: TimedRun, events: readonly InboxEvent[]): boolean {
  return (
    run.exitCode !== 0 &&
    events.some(({ type, at }) => {
      const atMs = Date.parse(at);

      return (type === 'cancel' || type === 'stop') && atMs >= startMs && atMs <= endMs;
    })
  );
}

function commandEnding(run: RunRecord, logs: RunLogEvidence): Ending {
  const { conflictFiles, blocked, lastLine } = logs.commandFailure(run);
  if (blocked !== undefined) {
    return ending('failed', `blocked: ${blocked}`);
  }
  if (conflictFiles !== undefined) {
    return ending(
      'conflict',
      conflictFiles.length === 0 ? undefined : `conflicting files: ${conflictFiles.join(', ')}`
    );
  }
  const exited = `exited with code ${run.exitCode}`;

  return ending(run.kind === 'setup' ? 'error' : 'failed', lastLine === undefined ? exited : `${exited}: ${lastLine}`);
}

function personaFailure(
  { run, state }: TimedRun,
  runs: readonly TimedRun[],
  input: RunExplanationsInput
): string | undefined {
  const blocked = input.logs.blockedReason(run);
  if (blocked !== undefined) {
    return `blocked: ${blocked}`;
  }
  if (run.verdict === 'fail' && state === 'failed') {
    return 'verdict FAIL';
  }

  return (
    recordedFailure(run, input) ?? (state === 'failed' && !continuesSession(run, runs) ? 'gave no verdict' : undefined)
  );
}

/** A message to a finished session is a run of its own that owes no verdict. */
function continuesSession(run: RunRecord, runs: readonly TimedRun[]): boolean {
  const index = runs.findIndex(other => other.run === run);

  return run.sessionId !== undefined && runs.slice(0, index).some(other => other.run.sessionId === run.sessionId);
}

/**
 * From the task's latest failure, whose reason names each run that failed by its label, e.g. 'salt did not write
 * salt.md'. A reason belongs to the run with the longest label it starts with, so 'salt for a/b ...' is not salt's.
 */
function recordedFailure(run: RunRecord, { view: { task } }: RunExplanationsInput): string | undefined {
  const { lastFailure } = task;
  const round = latestRound(task.runs, run.stage);
  if (lastFailure?.stage !== run.stage || !round.includes(run)) {
    return undefined;
  }
  const prefixes = round.flatMap(other => runAgentLabel(other) ?? []).map(label => `${label} `);
  const prefix = `${runAgentLabel(run)} `;

  const owner = (reason: string) =>
    prefixes
      .filter(candidate => reason.startsWith(candidate))
      .toSorted()
      .at(-1);

  return lastFailure.reason
    .split('; ')
    .find(reason => owner(reason) === prefix)
    ?.slice(prefix.length);
}

function runCauses(runs: readonly EndedRun[], input: RunExplanationsInput): ReadonlyMap<string, RunCause> {
  const causes = new Map<string, RunCause>();
  const worked: EndedRun[] = [];

  for (const timed of runs) {
    const { kind, runId } = timed.run;
    if (kind === 'before-gate') {
      continue;
    }
    causes.set(runId, causeOf(timed, { worked, causes, input }));
    if (kind !== 'setup') {
      worked.push(timed);
    }
  }

  return causes;
}

interface Earlier {
  /** The runs before this one that did a stage's work. */
  readonly worked: readonly EndedRun[];
  readonly causes: ReadonlyMap<string, RunCause>;
  readonly input: RunExplanationsInput;
}

function causeOf(timed: EndedRun, earlier: Earlier): RunCause {
  const prior = earlier.worked.at(-1);
  if (prior === undefined) {
    return { kind: 'first' };
  }

  const between = earlier.input.events.filter(({ at }) => {
    const atMs = Date.parse(at);

    return atMs > prior.startMs && atMs <= timed.startMs;
  });

  return prior.run.stage === timed.run.stage
    ? repeatCause(timed, prior, { ...earlier, between })
    : entryCause(timed, prior, { ...earlier, between });
}

interface Interval extends Earlier {
  /** The inbox events since the run before this one started. */
  readonly between: readonly InboxEvent[];
}

/** Why the task came to the stage from another one. */
function entryCause({ run }: EndedRun, prior: EndedRun, { worked, input, between }: Interval): RunCause {
  const from = between.findLast(event => event.type === 'resume' && event.from !== undefined);
  if (from?.type === 'resume' && from.from !== undefined) {
    return { kind: 'resume', from: from.from };
  }

  const order = input.config.workflow.stages.map(({ name }) => name);
  if (order.includes(run.stage) && order.indexOf(run.stage) < order.indexOf(prior.run.stage)) {
    return sendBackCause(run, prior, { worked, input });
  }

  return worked.some(other => other.run.stage === run.stage)
    ? { kind: 'follows', stage: prior.run.stage }
    : { kind: 'first' };
}

function sendBackCause(
  run: RunRecord,
  prior: EndedRun,
  { worked, input }: Pick<Earlier, 'input' | 'worked'>
): RunCause {
  const { stage } = prior.run;
  if (prior.ending.outcome === 'conflict') {
    return { kind: 'conflict-fix', stage, files: input.logs.commandFailure(prior.run).conflictFiles ?? [] };
  }

  const reason = roundFailures(prior, worked);
  const context = input.logs.feedback(run);

  const findings =
    context === undefined
      ? []
      : (sentBackReason({ config: input.config, task: { lastFailure: { stage, reason: reason ?? '', context } } })
          ?.findings ?? []);

  return {
    kind: 'sent-back',
    stage,
    ...(reason === undefined ? {} : { reason }),
    findings: firstLines(findings.flatMap(({ lines }) => lines)),
    ...(run.escalatedAfter === undefined ? {} : { escalatedAfter: run.escalatedAfter }),
  };
}

function firstLines(lines: readonly string[]): string[] {
  const filled = lines.filter(line => line.trim() !== '');

  return filled.length > FINDINGS_LINES ? [...filled.slice(0, FINDINGS_LINES), '...'] : filled;
}

/** What failed in the stage's last round, e.g. 'heat verdict FAIL'. */
function roundFailures(last: EndedRun, worked: readonly EndedRun[]): string | undefined {
  const { stage, round } = last.run;
  const inRound = round === undefined ? [last] : worked.filter(({ run }) => run.stage === stage && run.round === round);

  const failures = inRound.flatMap(({ run, ending: { outcome, reason } }) =>
    outcome === 'passed' || reason === undefined
      ? []
      : [run.persona === undefined ? reason : `${runAgentLabel(run)} ${reason}`]
  );

  return failures.length === 0 ? undefined : failures.join('; ');
}

/** Why the stage ran again without leaving it. */
function repeatCause({ run }: EndedRun, prior: EndedRun, { between, causes, worked }: Interval): RunCause {
  const reply = between.findLast(event => event.type === 'reply' && event.stage === run.stage);
  if (reply?.type === 'reply') {
    return { kind: 'reply', text: reply.text };
  }

  const resume = between.findLast(
    event => event.type === 'resume' && (event.from === undefined || event.from === run.stage)
  );

  if (resume?.type === 'resume') {
    return { kind: 'resume', ...(resume.from === undefined ? {} : { from: resume.from }) };
  }
  if (run.newInput === 'chat') {
    const message = between.findLast(({ type }) => type === 'message');

    return { kind: 'message', ...(message?.type === 'message' ? { text: message.text } : {}) };
  }

  const shared = causes.get(prior.run.runId);
  const failureDriven = shared?.kind === 'retry' || shared?.kind === 'escalation';
  if (run.note?.startsWith(NEW_SESSION_NOTE) && shared !== undefined) {
    return failureDriven && escalated(run, worked) ? failureRepeat(priorRoundEnding(prior, worked), true) : shared;
  }

  const sameRound =
    run.round !== undefined && run.round === prior.run.round && runAgentLabel(run) !== runAgentLabel(prior.run);

  if (sameRound && shared !== undefined) {
    const before = worked.findLast(other => other.run.stage === run.stage && other.run.round !== run.round);

    return failureDriven && before !== undefined
      ? failureRepeat(priorRoundEnding(before, worked), escalated(run, worked))
      : shared;
  }

  return failureRepeat(priorRoundEnding(prior, worked), escalated(run, worked));
}

/** True when the run launched on a different escalation step than the previous run of its label in the stage. */
function escalated(run: RunRecord, worked: readonly EndedRun[]): boolean {
  const agent = runAgentLabel(run);
  const previous = worked.findLast(other => other.run.stage === run.stage && runAgentLabel(other.run) === agent);

  return run.escalatedAfter !== undefined && run.escalatedAfter !== previous?.run.escalatedAfter;
}

/** The cause of a repeat after the stage's previous round ended. */
function failureRepeat({ outcome, reason }: Ending, escalatedRun: boolean): RunCause {
  const why = reason === undefined ? {} : { reason };

  return (outcome === 'failed' || outcome === 'error') && escalatedRun
    ? { kind: 'escalation', ...why }
    : { kind: 'retry', after: outcome, ...why };
}

/** How the stage's last round ended: failed when any of its runs did, with each failure's reason. */
function priorRoundEnding(prior: EndedRun, worked: readonly EndedRun[]): Ending {
  const { stage, round } = prior.run;
  if (round === undefined) {
    return prior.ending;
  }
  const inRound = worked.filter(({ run }) => run.stage === stage && run.round === round);
  const failed = inRound.find(({ ending: { outcome } }) => outcome === 'failed' || outcome === 'error');

  return failed === undefined ? prior.ending : ending(failed.ending.outcome, roundFailures(prior, worked));
}
