import type { BriefChatView, EndedDependencies, TaskView } from '../engine/tasks/view/task-view.js';
import type { ResumeTarget } from '../engine/workflow/resume-target.js';
import type { Hold, SizeSource, TaskState, TaskStatus } from '../tasks/task-state.js';

import { onOneLine } from '../config/parsing/one-line.js';
import { personaForStage } from '../config/personas/stage-persona.js';
import {
  type ConfiguredWorkflow,
  type EscalationStep,
  isPersonaStage,
  type Persona,
  personaEntries,
  type RunnerKind,
} from '../config/schema.js';
import { escalationStep } from '../config/stages/escalation.js';
import { escalatedLaunch } from '../config/stages/low-effort.js';
import { findStage } from '../engine/workflow/stage-lookup.js';
import { stageFitsSize } from '../engine/workflow/stage-skip.js';
import { type StageHold, stageHoldSubject } from '../queue/stage-holds.js';
import { type AgentSession, latestAgentSession, roundSessions } from '../tasks/agent-session.js';
import { latestRuns } from '../tasks/latest-round.js';
import { runAgentLabel } from '../tasks/run-agent.js';
import { NEVER_DONE_STATUSES, noChangesNote } from '../tasks/task-state.js';
import { brainstormNote, brainstormSuffix } from './brainstorm-text.js';
import { formatDuration } from './duration-label.js';
import { isLiveRun } from './timed-runs.js';

export function statusLabel(view: TaskView): string {
  const stale = view.stale ? ' (stale)' : '';

  return `${view.task.status}${stale}${brainstormSuffix(view.task)}`;
}

/** Why a done task needed no change; undefined for every other task. */
export function noChangeEnding(task: Pick<TaskState, 'noChanges' | 'status'>): string | undefined {
  return task.status === 'done' && task.noChanges !== undefined ? noChangesNote(task.noChanges) : undefined;
}

export function gateLabel(view: TaskView): string {
  return view.gate ?? '-';
}

/** How the conversation with the brief agent goes, or '-' when nobody has talked to it. Detail views. */
export function briefChatLabel(briefChat: BriefChatView | undefined): string {
  if (briefChat === undefined) {
    return '-';
  }

  return briefChat.status === 'failed' ? `failed: ${briefChat.error}` : briefChat.status;
}

/** Why the last update of the brief failed, on one line; undefined unless it did. */
export function briefFailure(briefChat: BriefChatView | undefined): string | undefined {
  return briefChat?.status === 'failed' ? `The brief update failed: ${onOneLine(briefChat.error)}` : undefined;
}

/** The task's size, or '-' when unsized. Tables and lists. */
export function sizeLabel(view: TaskView): string {
  return view.task.size?.value ?? '-';
}

const SIZE_SOURCE_WORDS: Readonly<Record<SizeSource, string>> = {
  given: 'set by --size',
  signal: 'chosen at intake',
};

/** The size and where it came from, e.g. 'small (set by --size)', or '-' when unsized. Detail views. */
export function sizeDetailLabel(view: TaskView): string {
  const { size } = view.task;

  return size === undefined ? '-' : `${size.value} (${SIZE_SOURCE_WORDS[size.source]})`;
}

/** "a, a/b"; undefined when the task touches no scope. */
export function scopesLabel({ scopes }: Pick<TaskState, 'scopes'>): string | undefined {
  return scopes?.join(', ');
}

/** startedAt of the earliest run in the trailing streak of runs whose stage is task.stage; undefined when none. */
export function stageStartedAt(task: Pick<TaskState, 'runs' | 'stage'>): string | undefined {
  const lastOther = task.runs.findLastIndex(run => run.stage !== task.stage);

  return task.runs[lastOther + 1]?.startedAt;
}

/**
 * `<stage>  <size>  <status>  <duration> in stage`, then `  <personas> working` while any works; the duration is '-'
 * before the stage has a run.
 */
export function compactStatusLine(view: TaskView, now: Date): string {
  const started = stageStartedAt(view.task);
  const inStage = started === undefined ? '-' : formatDuration(now.getTime() - Date.parse(started));

  const parts = [view.task.stage, sizeLabel(view), statusLabel(view), `${inStage} in stage`, workingLabel(view)];

  return parts.filter(part => part !== undefined).join('  ');
}

function sessionText(session: AgentSession): string {
  return `${session.name} (${session.id})`;
}

/** "<session name> (<session id>)" of the latest agent session; undefined before one exists. */
export function sessionLabel(task: Pick<TaskState, 'id' | 'runs'>): string | undefined {
  const session = latestAgentSession(task);

  return session === undefined ? undefined : sessionText(session);
}

/** "<name> (<id>)" of each of roundSessions, joined with ", "; undefined when none. */
export function roundSessionsLabel(task: Pick<TaskState, 'id' | 'runs'>): string | undefined {
  const sessions = roundSessions(task);

  return sessions.length === 0 ? undefined : sessions.map(sessionText).join(', ');
}

type WorkingView = Pick<TaskView, 'driverAlive' | 'driverStartedAt' | 'task'>;

const WORKING_STATUSES: ReadonlySet<TaskStatus> = new Set(['awaiting_gate', 'brainstorming', 'running']);

/** The personas at work on the stage or on an answer at its gate or in a brainstorm, in latestRuns order; [] at every other status. */
export function workingPersonas(view: WorkingView): string[] {
  if (!WORKING_STATUSES.has(view.task.status)) {
    return [];
  }

  return latestRuns(view.task.runs)
    .filter(run => isLiveRun(run, view))
    .flatMap(run => runAgentLabel(run) ?? []);
}

/** "salt, heat working"; undefined when nobody works. */
export function workingLabel(view: WorkingView): string | undefined {
  const working = workingPersonas(view);

  return working.length === 0 ? undefined : `${working.join(', ')} working`;
}

export interface StagePersona {
  readonly persona: string;
  readonly runner: RunnerKind;
  /** Persona.model; absent when the persona uses the runner's default. */
  readonly model?: string;
}

function nextLaunch(persona: Persona, step: EscalationStep | undefined): StagePersona {
  const { runner, model } = step === undefined ? persona : escalatedLaunch(persona, step);
  const base = { persona: persona.name, runner };

  return model === undefined ? base : { ...base, model };
}

function personaOf(config: ConfiguredWorkflow, stageName: string) {
  const stage = findStage(config.workflow, stageName);
  if (stage === undefined || !isPersonaStage(stage)) {
    return undefined;
  }

  return personaForStage(config.personas, stage);
}

/**
 * The personas the stage runs, in config order, each on the runner and model its next run uses; without a size, all it
 * lists. [] for unknown stages and stages without personas; a persona that is not loaded is left out.
 */
export function stagePersonas(
  config: ConfiguredWorkflow,
  task: Pick<TaskState, 'size' | 'stage' | 'stageFailures'>
): StagePersona[] {
  const stage = findStage(config.workflow, task.stage);
  const entries = stage === undefined ? [] : personaEntries(stage);
  const failures = task.stageFailures?.[task.stage] ?? 0;

  return entries
    .filter(entry => stageFitsSize(entry, task))
    .flatMap(entry => {
      const persona = personaForStage(config.personas, entry);

      return persona === undefined ? [] : [nextLaunch(persona, escalationStep(entry.escalate, failures))];
    });
}

/** Who a message goes to: the working personas, else the stage's, joined with ", "; undefined for a stage without any. */
export function messageRecipients(config: ConfiguredWorkflow, view: WorkingView): string | undefined {
  const working = workingPersonas(view);
  const names = working.length > 0 ? working : stagePersonas(config, view.task).map(({ persona }) => persona);

  return names.length === 0 ? undefined : names.join(', ');
}

/**
 * The file a stage's gate is about: the stage persona's last `writes` entry, else its `captureTo`.
 * undefined for unknown stages, command/cleanup stages, unknown personas, or personas that write nothing.
 */
export function gateKeyFile(config: ConfiguredWorkflow, stageName: string): string | undefined {
  const persona = personaOf(config, stageName);

  return persona?.writes.at(-1) ?? persona?.captureTo;
}

const GATE_WORDS: Readonly<Record<string, string>> = {
  'questions.md': 'answer questions',
  'design.md': 'review design',
  'onboarding.md': 'review onboarding',
};

/** "T-002, T-004 cancelled, T-003 split"; '' when no dependency ended. */
function endedLabel(ended: EndedDependencies): string {
  return NEVER_DONE_STATUSES.filter(ending => ended[ending].length > 0)
    .map(ending => `${ended[ending].join(', ')} ${ending}`)
    .join(', ');
}

/** What a needsYou task waits for, in words; undefined when the task does not need the user. */
export function waitingLabel(
  view: Pick<TaskView, 'ended' | 'needsYou' | 'stale' | 'task'>,
  keyFile: string | undefined
): string | undefined {
  if (!view.needsYou) {
    return undefined;
  }
  if (view.stale) {
    return 'stale driver';
  }
  if (view.task.status === 'awaiting_tasks') {
    return endedLabel(view.ended);
  }
  if (view.task.status === 'brainstorming') {
    return 'end brainstorm';
  }
  if (view.task.status !== 'awaiting_gate') {
    return view.task.status;
  }

  return (keyFile === undefined ? undefined : GATE_WORDS[keyFile]) ?? `approve ${view.task.stage}`;
}

/** '1 question', '2 questions'; undefined for 0 or no count, and once the gate was answered. */
export function questionCountLabel({
  gateQuestionCount,
  waitsForSlot,
}: Pick<TaskView, 'gateQuestionCount' | 'waitsForSlot'>): string | undefined {
  if (gateQuestionCount === undefined || gateQuestionCount === 0 || waitsForSlot) {
    return undefined;
  }

  return gateQuestionCount === 1 ? '1 question' : `${gateQuestionCount} questions`;
}

/** "held by skill: waits for T-011", or "held by cli" without a reason. */
export function holdLabel(hold: Hold): string {
  const by = `held by ${hold.source}`;

  return hold.reason === undefined ? by : `${by}: ${hold.reason}`;
}

/** Why a queued task does not start: "waits for T-008, T-009" and the hold, in that order; [] when eligible. */
export function queueMarkers(entry: { readonly waitsFor: readonly string[]; readonly hold?: Hold }): string[] {
  const waits = entry.waitsFor.length === 0 ? [] : [`waits for ${entry.waitsFor.join(', ')}`];

  return entry.hold === undefined ? waits : [...waits, holdLabel(entry.hold)];
}

/** "T-001, T-002 (cancelled), T-003 (split)"; '' for no ids. */
export function dependencyIdsLabel(ids: readonly string[], ended: EndedDependencies): string {
  const labels = new Map(
    NEVER_DONE_STATUSES.flatMap(ending => ended[ending].map(id => [id, `${id} (${ending})`] as const))
  );

  return ids.map(id => labels.get(id) ?? id).join(', ');
}

type WaitView = Pick<TaskView, 'ended' | 'stageHold' | 'task' | 'waitsFor'>;

/** What an awaiting_tasks task waits for. */
export type Awaited =
  | { readonly kind: 'dependencies'; readonly ids: readonly string[]; readonly ended: EndedDependencies }
  | { readonly kind: 'hold'; readonly hold: StageHold };

/**
 * The hold when the driver recorded heldSince, because it does that only for a hold; else the open dependencies; else
 * a hold the driver has not seen yet. Undefined unless the task is awaiting_tasks for one of them.
 */
export function awaitedOf(view: WaitView): Awaited | undefined {
  const { task, waitsFor, ended, stageHold } = view;
  if (task.status !== 'awaiting_tasks') {
    return undefined;
  }
  if (stageHold !== undefined && (task.heldSince !== undefined || waitsFor.length === 0)) {
    return { kind: 'hold', hold: stageHold };
  }

  return waitsFor.length > 0 ? { kind: 'dependencies', ids: waitsFor, ended } : undefined;
}

/** The ids of the tasks that a waiting task waits for. */
export function awaitedIds(view: WaitView): readonly string[] {
  const awaited = awaitedOf(view);
  if (awaited === undefined) {
    return [];
  }

  return awaited.kind === 'hold' ? [awaited.hold.taskId] : awaited.ids;
}

/** "T-001, T-002 (cancelled)" or "T-126 to merge its conflict fix"; follows "waits for". */
export function awaitedSubject(view: WaitView): string | undefined {
  const awaited = awaitedOf(view);
  if (awaited === undefined) {
    return undefined;
  }

  return awaited.kind === 'hold'
    ? stageHoldSubject(awaited.hold, view.task.stage)
    : dependencyIdsLabel(awaited.ids, awaited.ended);
}

/** "waits for T-001, T-002 (cancelled)"; undefined unless the task is awaiting_tasks for a task. */
export function dependencyWaitLabel(view: WaitView): string | undefined {
  const subject = awaitedSubject(view);

  return subject === undefined ? undefined : `waits for ${subject}`;
}

const SLOT_WAIT_LABEL = 'waits for a free slot';

/** Why a started task that needs nobody rests: "waits for a free slot", else dependencyWaitLabel. */
export function waitReasonLabel(view: Pick<TaskView, 'waitsForSlot'> & WaitView): string | undefined {
  return view.waitsForSlot ? SLOT_WAIT_LABEL : dependencyWaitLabel(view);
}

/** How to go on from a brainstorm, or what a waiting task waits for, else task.note. */
export function noteText(view: Pick<TaskView, 'waitsForSlot'> & WaitView): string | undefined {
  return brainstormNote(view.task) ?? waitReasonLabel(view) ?? view.task.note;
}

const SAFE_SHELL_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;

export function shellQuote(word: string): string {
  if (SAFE_SHELL_WORD.test(word)) {
    return word;
  }

  return `'${word.replaceAll("'", "'\\''")}'`;
}

/** A command line that resumes the session from any terminal. */
export function sessionResumeCommandLine(target: ResumeTarget): string {
  return `cd ${shellQuote(target.cwd)} && ${target.argv.map(shellQuote).join(' ')}`;
}
