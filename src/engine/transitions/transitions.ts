import type { ContentId } from '../../git/git-service.js';
import type { ApplyInboxEvent, ApplyStageResult, InboxEffect, StageResult } from '../engine-contracts.js';

import {
  conflictWaitOf,
  type FixCause,
  type Gate,
  loopTarget,
  runsNoPersonas,
  type Stage,
  type Workflow,
} from '../../config/schema.js';
import { lastEscalation } from '../../config/stages/escalation.js';
import {
  type ConflictFix,
  ENDABLE_STATUSES,
  type HoldNext,
  type InboxEvent,
  type NoChanges,
  noChangesNote,
  RESUMABLE_STATUSES,
  type StageFailure,
  type TaskState,
  type TaskStatus,
  TERMINAL_STATUSES,
  withoutHeldSince,
} from '../../tasks/task-state.js';
import { withFreshAllowance } from '../driver/limits/run-limits.js';
import { hasCurrentStageSession } from '../driver/stage/stage-session.js';
import { joinTexts } from '../join-texts.js';
import { resumeFromProblem, stagesBetween } from '../workflow/resume-stage.js';
import { findStage, nextStage, requireStage, stageIndex } from '../workflow/stage-lookup.js';
import { brainstormWrapUp, holdAfterResult, startBrainstorm, withoutBrainstorm } from './brainstorm-hold.js';
import {
  holdCommandStageFeedback,
  holdFeedback,
  undeliveredFeedbackNote,
  withoutRunFeedback,
} from './held-feedback.js';
import { remainingConflictFix, startConflictFix } from './repair/conflict-fix.js';
import { settleLowEffortFix, startLowEffortFix } from './repair/low-effort-fix.js';
import { riskGateFor, type TaskRisk } from './risk-gate.js';

type PassResult = Extract<StageResult, { kind: 'pass' }>;

type Transition = { task: TaskState; effect: InboxEffect };

const NO_EFFECT: InboxEffect = { kind: 'none' };

function withoutReply(task: TaskState): TaskState {
  const { repliedStage: _replied, repliedWithAnswers: _answers, ...rest } = task;

  return rest;
}

/** Answers settle the gate only while pendingFeedback still carries them to the stage. */
function withoutAnswers(task: TaskState): TaskState {
  const { repliedWithAnswers: _answers, ...rest } = task;

  return rest;
}

function replyOf(task: TaskState): Pick<TaskState, 'repliedStage' | 'repliedWithAnswers'> {
  const { repliedStage, repliedWithAnswers } = task;

  return {
    ...(repliedStage === undefined ? {} : { repliedStage }),
    ...(repliedWithAnswers === undefined ? {} : { repliedWithAnswers }),
  };
}

function withoutGateMarkers(task: TaskState): TaskState {
  const { gateHeldByFac: _held, pathHold: _pathHold, beforeGateFailed: _failed, ...rest } = withoutReply(task);

  return rest;
}

function withConflictFix(task: TaskState, fix: ConflictFix | undefined): TaskState {
  const { conflictFix: _fix, ...rest } = task;

  return fix === undefined ? rest : { ...rest, conflictFix: fix };
}

/** Records the first conflict on the way to a stage that waits for conflicts. */
function withOpenConflict(task: TaskState, workflow: Workflow, now: string): TaskState {
  const ahead = workflow.stages.slice(stageIndex(workflow, task.stage));
  if (task.openConflict !== undefined || !ahead.some(stage => conflictWaitOf(stage) !== undefined)) {
    return task;
  }

  return { ...task, openConflict: { stage: task.stage, since: now } };
}

/** Drops openConflict when the stage the task passes or skips waits for conflicts: the fix has landed. */
function closeConflict(task: TaskState, workflow: Workflow): TaskState {
  const stage = findStage(workflow, task.stage);
  if (stage === undefined || conflictWaitOf(stage) === undefined) {
    return task;
  }
  const { openConflict: _conflict, ...rest } = task;

  return rest;
}

/** A task that needed no change ends with the reason, also when its cleanup blocked on the way and lost the note. */
function finish(task: TaskState): TaskState {
  return { ...withoutBrainstorm(task), ...finishNote(task), status: 'done' };
}

/** A task that ends with text no agent read says so. */
function finishNote(task: TaskState): { note?: string } {
  if (task.noChanges !== undefined) {
    return { note: noChangesNote(task.noChanges) };
  }
  const undelivered = joinTexts([task.heldFeedback, task.pendingFeedback]);

  return undelivered === undefined ? {} : { note: undeliveredFeedbackNote(undelivered) };
}

/** Moves to the next stage, or to done; note, pendingFeedback and failureFeedback stay for the next stage that runs. */
function moveToNext(task: TaskState, workflow: Workflow): TaskState {
  const settled = settleLowEffortFix(withoutGateMarkers(task));
  const next = nextStage(workflow, task.stage);
  if (next === undefined) {
    return finish(settled);
  }
  const fix = remainingConflictFix(task.conflictFix, next.name, workflow);

  return { ...withConflictFix(settled, fix), stage: next.name, status: 'ready' };
}

function advance(task: TaskState, workflow: Workflow): TaskState {
  const { note: _note, ...rest } = withoutRunFeedback(task);

  return moveToNext(rest, workflow);
}

/** pendingFeedback at a gate holds messages no agent has read yet, so it stays for the next agent run. */
function approveGate(task: TaskState, workflow: Workflow): TaskState {
  const { note: _note, ...rest } = task;

  return moveToNext(rest, workflow);
}

/** From here on stageSkipReason skips every stage but cleanup. */
function withNoChanges(task: TaskState, noChanges: NoChanges): TaskState {
  const {
    heldFeedback: _held,
    conflictFix: _fix,
    lastFailure: _failure,
    ...rest
  } = withoutRunFeedback(withoutGateMarkers(task));

  return { ...rest, noChanges, note: noChangesNote(noChanges) };
}

function applyNoChanges(
  task: TaskState,
  workflow: Workflow,
  { persona, reason }: Extract<StageResult, { kind: 'no-changes' }>
): TaskState {
  return moveToNext(withNoChanges(task, { by: persona, stage: task.stage, reason }), workflow);
}

function awaitGate(task: TaskState, notes: Omit<PassResult, 'kind' | 'needsHuman'>): TaskState {
  const rest = withoutRunFeedback(withoutGateMarkers(task));
  const note = notes.stageNote ?? `Approve or reply to continue past "${task.stage}"`;
  const withGateNote = notes.gateNote === undefined ? note : `${note}. ${notes.gateNote}`;

  return {
    ...rest,
    status: 'awaiting_gate',
    note: withGateNote,
    ...(notes.gateHeldByFac === undefined ? {} : { gateHeldByFac: notes.gateHeldByFac }),
    ...(notes.beforeGateFailed === undefined ? {} : { beforeGateFailed: notes.beforeGateFailed }),
  };
}

/** Whether a passing stage stops at its gate: human always, if-needed unless the persona said NEEDS_HUMAN: NO. */
export function waitsAtGate(gate: Gate, needsHuman: boolean | undefined): boolean {
  return gate === 'human' || (gate === 'if-needed' && needsHuman !== false);
}

export interface PassGate {
  taskRisk: TaskRisk;
  /** The current stage's gate got answers. */
  answered: boolean;
}

export function isWaitingPass(stage: Stage, result: StageResult, passGate: PassGate): result is PassResult {
  if (result.kind !== 'pass') {
    return false;
  }
  if (passGate.answered && result.gateHeldByFac !== true) {
    return false;
  }

  return waitsAtGate(riskGateFor({ stage, ...passGate.taskRisk }), result.needsHuman);
}

export function passGateOf(task: TaskState, workflow: Workflow): PassGate {
  return {
    taskRisk: { risk: task.risk, policy: workflow.riskPolicy },
    answered: task.repliedStage === task.stage && task.repliedWithAnswers === true,
  };
}

/** Drops lastFailure when it belongs to the stage that just passed. */
function clearPassedFailure(task: TaskState): TaskState {
  if (task.lastFailure?.stage !== task.stage) {
    return task;
  }
  const { lastFailure: _failure, ...rest } = task;

  return rest;
}

/** Drops branchMoved when the stage that just passed has an agent, which saw the moved branch. */
function clearBranchMoved(task: TaskState, workflow: Workflow): TaskState {
  if (runsNoPersonas(requireStage(workflow, task.stage))) {
    return task;
  }
  const { branchMoved: _moved, ...rest } = task;

  return rest;
}

function applyPass(task: TaskState, workflow: Workflow, result: PassResult): TaskState {
  const stage = requireStage(workflow, task.stage);
  const held = holdCommandStageFeedback(task, stage);
  const cleared = clearBranchMoved(closeConflict(clearPassedFailure(held), workflow), workflow);
  const passed = { ...cleared, conflictLoops: { ...task.conflictLoops, [task.stage]: 0 } };

  return isWaitingPass(stage, result, passGateOf(task, workflow))
    ? awaitGate(passed, result)
    : advance(passed, workflow);
}

type LoopTarget = NonNullable<ReturnType<typeof loopTarget>>;

/** Why the task goes back, which per-stage counter that spends, its cap, and the note written when the cap is exceeded. */
interface LoopBudget {
  cause: FixCause;
  counter: 'conflictLoops' | 'loops';
  cap: (target: LoopTarget) => number;
  blockedNote: (count: number) => string;
}

/** Counts a failure of the stage's work, unless the stage never escalates. */
function countStageFailure(task: TaskState, stage: Stage): TaskState {
  if (lastEscalation(stage) === 0) {
    return task;
  }
  const failures = (task.stageFailures?.[stage.name] ?? 0) + 1;

  return { ...task, stageFailures: { ...task.stageFailures, [stage.name]: failures } };
}

/** The task, counted and ready to run the stage on its next escalation step; undefined once the last step has failed. */
function escalated(task: TaskState, stage: Stage): TaskState | undefined {
  if ((task.stageFailures?.[stage.name] ?? 0) >= lastEscalation(stage)) {
    return undefined;
  }
  const { note: _note, ...rest } = countStageFailure(task, stage);

  return { ...rest, status: 'ready' };
}

/** A failed stage without onFail: runs again until its last escalation step has failed too, then waits for a person. */
function retryOrBlock(task: TaskState, stage: Stage, lastFailure: StageFailure): TaskState {
  const next = escalated(task, stage);

  return next === undefined
    ? { ...task, lastFailure, status: 'blocked', note: lastFailure.reason }
    : { ...withoutAnswers(withoutRunFeedback(next)), lastFailure, failureFeedback: lastFailure.context };
}

/** A run error, such as a model the runner cannot serve, moves an escalating stage to its next step; otherwise the task fails. */
function applyError(task: TaskState, workflow: Workflow, result: Extract<StageResult, { kind: 'error' }>): TaskState {
  const failed: TaskState = { ...task, status: 'failed', note: result.reason };
  // The driver reports a stage that left the workflow as an error too; that task can only fail.
  const stage = findStage(workflow, task.stage);
  const next = stage === undefined ? undefined : escalated(task, stage);

  return next === undefined ? failed : { ...next, note: `${result.reason}; running it again on the next step` };
}

function loopBack(
  task: TaskState,
  workflow: Workflow,
  input: { budget: LoopBudget; reason: string; failureContext: string }
): TaskState {
  const lastFailure: StageFailure = { stage: task.stage, reason: input.reason, context: input.failureContext };
  const stage = requireStage(workflow, task.stage);
  const held = holdCommandStageFeedback(task, stage);
  const target = loopTarget(stage);
  if (target === undefined) {
    return retryOrBlock(held, stage, lastFailure);
  }

  const { cause, counter, cap, blockedNote } = input.budget;
  const count = (task[counter][task.stage] ?? 0) + 1;
  const spent = { [counter]: { ...task[counter], [task.stage]: count } };
  if (count > cap(target)) {
    return { ...held, ...spent, lastFailure, status: 'blocked', note: blockedNote(count) };
  }
  // A rebase conflict comes from other merges, not from this task's work, so only conflictLoops caps it.
  const countsCycle = cause !== 'conflict';
  if (countsCycle && task.cycles >= workflow.maxCycles) {
    const note = `${input.reason} (already sent back ${task.cycles} times, the maxCycles limit)`;

    return { ...held, ...spent, lastFailure, status: 'blocked', note };
  }

  const settled = settleLowEffortFix(held);
  const counted = cause === 'failure' ? countStageFailure(settled, requireStage(workflow, target.onFail)) : settled;
  const { note: _note, conflictFix: _fix, ...rest } = withoutRunFeedback(withoutReply(counted));

  return {
    ...startLowEffortFix(rest, workflow, { target: target.onFail, cause }),
    ...spent,
    cycles: countsCycle ? task.cycles + 1 : task.cycles,
    lastFailure,
    stage: target.onFail,
    status: 'ready',
    failureFeedback: input.failureContext,
  };
}

function applyFail(task: TaskState, workflow: Workflow, result: Extract<StageResult, { kind: 'fail' }>): TaskState {
  const budget: LoopBudget = {
    cause: 'failure',
    counter: 'loops',
    cap: target => target.maxLoops,
    blockedNote: count => `${result.reason} (failed ${count} times)`,
  };

  return loopBack(task, workflow, { budget, reason: result.reason, failureContext: result.failureContext });
}

function applyConflict(
  task: TaskState,
  workflow: Workflow,
  input: { result: Extract<StageResult, { kind: 'conflict' }>; now: string }
): TaskState {
  const { result, now } = input;

  const budget: LoopBudget = {
    cause: 'conflict',
    counter: 'conflictLoops',
    cap: target => target.conflictLoops,
    blockedNote: count =>
      `rebase conflict persisted after ${count} attempts; conflicting files: ${result.files.join(', ')}`,
  };

  const moved = loopBack(withOpenConflict(task, workflow, now), workflow, {
    budget,
    reason: result.reason,
    failureContext: result.failureContext,
  });

  if (moved.status === 'blocked') {
    return moved;
  }

  return withConflictFix(moved, startConflictFix(workflow, { onFail: moved.stage, conflictStage: task.stage }));
}

/** Waits for a person whatever onFail says, because no earlier stage can fix the cause. */
function applyBlocked(task: TaskState, result: Extract<StageResult, { kind: 'blocked' }>): TaskState {
  return {
    ...task,
    status: 'blocked',
    note: result.note ?? `${result.reason}; fix it, then fac resume ${task.id}`,
    lastFailure: { stage: task.stage, reason: result.reason, context: result.failureContext },
  };
}

/** The stage has not run, so nothing but the status, the note and the gate markers changes. */
function holdForPaths(
  task: TaskState,
  workflow: Workflow,
  { contents }: Extract<StageResult, { kind: 'path-hold' }>
): TaskState {
  const files = Object.keys(contents).toSorted();
  const onFail = loopTarget(requireStage(workflow, task.stage))?.onFail;
  const reply = onFail === undefined ? '' : `, or reply to send it back to "${onFail}"`;
  const note = `Changes files that need a human: ${files.join(', ')}. Approve to go on with "${task.stage}"${reply}`;

  return {
    ...withoutGateMarkers(task),
    ...replyOf(task),
    status: 'awaiting_gate',
    gateHeldByFac: true,
    pathHold: { contents },
    note,
  };
}

function applyResult(
  task: TaskState,
  workflow: Workflow,
  { result, now }: { result: StageResult; now: string }
): TaskState {
  switch (result.kind) {
    case 'pass':
      return applyPass(task, workflow, result);
    case 'fail':
      return applyFail(task, workflow, result);
    case 'conflict':
      return applyConflict(task, workflow, { result, now });
    case 'blocked':
      return applyBlocked(task, result);
    case 'no-changes':
      return applyNoChanges(task, workflow, result);
    case 'error':
      return applyError(task, workflow, result);
    case 'stopped':
      return { ...task, status: 'paused', note: 'stopped by user' };
    case 'limit':
      return { ...task, status: 'blocked', note: result.note };
    case 'path-hold':
      return holdForPaths(task, workflow, result);
    case 'skipped':
      return moveToNext(closeConflict(task, workflow), workflow);
  }
}

export const applyStageResult: ApplyStageResult = ({ task, workflow, result, now }) => ({
  ...holdAfterResult({ task, applied: applyResult(task, workflow, { result, now }), workflow, result }),
  updatedAt: now,
});

function ignored(task: TaskState): Transition {
  return { task, effect: NO_EFFECT };
}

function atGate(task: TaskState, stage: string): boolean {
  return task.status === 'awaiting_gate' && task.stage === stage;
}

function revise(task: TaskState, input: { text: string; now: string; answered: boolean }): Transition {
  const { note: _note, conflictFix: _fix, ...rest } = withoutGateMarkers(settleLowEffortFix(task));
  const answered = input.answered ? { repliedWithAnswers: true as const } : {};

  return {
    task: {
      ...rest,
      ...answered,
      status: 'ready',
      pendingFeedback: joinTexts([task.pendingFeedback, input.text]),
      repliedStage: task.stage,
      updatedAt: input.now,
    },
    effect: { kind: 'revise' },
  };
}

/** Runs of the held stage would only hold again, so the text goes to the stage that can change the files. */
function replyToPathHold(task: TaskState, workflow: Workflow, input: { text: string; now: string }): Transition {
  const onFail = loopTarget(requireStage(workflow, task.stage))?.onFail;
  if (onFail === undefined) {
    return ignored(task);
  }

  const {
    note: _note,
    conflictFix: _fix,
    lastFailure: _failure,
    ...rest
  } = withoutGateMarkers(settleLowEffortFix(task));

  const moved: TaskState = {
    ...rest,
    ...loopsResetFrom(task, workflow, onFail),
    stage: onFail,
    status: 'ready',
    pendingFeedback: joinTexts([task.pendingFeedback, input.text]),
    updatedAt: input.now,
  };

  return { task: moved, effect: NO_EFFECT };
}

function reply(
  task: TaskState,
  workflow: Workflow,
  input: { stage: string; text: string; now: string; answered: boolean }
): Transition {
  if (!atGate(task, input.stage)) {
    return ignored(task);
  }

  return task.pathHold === undefined
    ? revise(task, { text: input.text, now: input.now, answered: input.answered })
    : replyToPathHold(task, workflow, { text: input.text, now: input.now });
}

const HALTABLE_STATUSES: ReadonlySet<TaskStatus> = new Set(['ready', 'running', 'awaiting_tasks']);

function halt(task: TaskState, note: string, now: string): Transition {
  if (!HALTABLE_STATUSES.has(task.status)) {
    return ignored(task);
  }

  return { task: { ...withoutHeldSince(task), status: 'paused', note, updatedAt: now }, effect: NO_EFFECT };
}

function isResumable(task: TaskState): boolean {
  return RESUMABLE_STATUSES.has(task.status);
}

/** `The "pr" stage failed: <reason>`, a blank line, then the stored failure context. */
function resumedFailureText(failure: StageFailure): string {
  return `The "${failure.stage}" stage failed: ${failure.reason}\n\n${failure.context}`;
}

function holdNote(verb: 'cancelled' | 'paused', source: string, reason: string | undefined): string {
  const by = `${verb} by ${source}`;

  return reason === undefined ? by : `${by}: ${reason}`;
}

function cancel(task: TaskState, event: Extract<InboxEvent, { type: 'cancel' }>, now: string): Transition {
  if (TERMINAL_STATUSES.has(task.status)) {
    return ignored(task);
  }

  const { heldFeedback: _held, ...rest } = withoutRunFeedback(
    withoutGateMarkers(withoutHeldSince(withoutBrainstorm(task)))
  );

  return {
    task: { ...rest, status: 'cancelled', note: holdNote('cancelled', event.source, event.reason), updatedAt: now },
    effect: NO_EFFECT,
  };
}

/** Whether the resting task is done with its stage: it waits at the gate, or a brainstorm holds it there. */
function hasPassedStage({ brainstorm, status }: TaskState): boolean {
  return status === 'awaiting_gate' || (brainstorm?.held !== undefined && brainstorm.held.next !== 'run');
}

function end(
  task: TaskState,
  workflow: Workflow,
  input: { event: Extract<InboxEvent, { type: 'done' }>; now: string }
): Transition {
  const { event, now } = input;
  if (!ENDABLE_STATUSES.includes(task.status)) {
    return ignored(task);
  }
  const noChanges: NoChanges = { by: event.source, stage: task.stage, reason: event.reason };
  const ending = withNoChanges(withoutBrainstorm(task), noChanges);
  const moved = hasPassedStage(task) ? moveToNext(ending, workflow) : { ...ending, status: 'ready' as const };

  return { task: { ...moved, updatedAt: now }, effect: NO_EFFECT };
}

/** A person who resumes a blocked task allows it maxCycles more. */
function cyclesAfterResume(task: TaskState): number {
  return task.status === 'blocked' ? 0 : task.cycles;
}

function resume(task: TaskState, workflow: Workflow, now: string): Transition {
  if (!isResumable(task)) {
    return ignored(task);
  }
  const { note: _note, ...rest } = withFreshAllowance(task, workflow);
  const loops = { ...task.loops, [task.stage]: 0 };
  const conflictLoops = { ...task.conflictLoops, [task.stage]: 0 };

  const cycles = cyclesAfterResume(task);

  return { task: { ...rest, loops, conflictLoops, cycles, status: 'ready', updatedAt: now }, effect: NO_EFFECT };
}

/** The loop counters once the task re-enters every stage from `from` through its current one. */
function loopsResetFrom(task: TaskState, workflow: Workflow, from: string): Pick<TaskState, 'conflictLoops' | 'loops'> {
  const reset = Object.fromEntries(stagesBetween(workflow, { from, to: task.stage }).map(stage => [stage, 0]));

  return { loops: { ...task.loops, ...reset }, conflictLoops: { ...task.conflictLoops, ...reset } };
}

/** Moves the task back to `from`, resets the loops it re-enters, and hands the current stage's failure to `from`. */
function resumeFrom(task: TaskState, workflow: Workflow, input: { from: string; now: string }): Transition {
  const { from, now } = input;
  if (!isResumable(task) || resumeFromProblem({ workflow, task, from }) !== undefined) {
    return ignored(task);
  }

  const {
    note: _note,
    lastFailure,
    conflictFix: _fix,
    noChanges,
    ...rest
  } = withoutRunFeedback(withoutReply(settleLowEffortFix(withFreshAllowance(task, workflow))));

  const ending = from === task.stage && noChanges !== undefined ? { noChanges } : {};
  const replied = from === task.stage && task.repliedStage !== undefined ? { repliedStage: task.repliedStage } : {};
  const feedback = lastFailure?.stage === task.stage ? { failureFeedback: resumedFailureText(lastFailure) } : {};

  const moved: TaskState = {
    ...rest,
    ...feedback,
    ...ending,
    ...replied,
    ...loopsResetFrom(task, workflow, from),
    cycles: cyclesAfterResume(task),
    stage: from,
    status: 'ready',
    updatedAt: now,
  };

  return { task: moved, effect: NO_EFFECT };
}

/** The stage has not run, so the task stays there and the driver checks its files once more. */
function approvePaths(task: TaskState, contents: Readonly<Record<string, ContentId>>): TaskState {
  const { note: _note, ...rest } = withoutGateMarkers(task);

  return { ...rest, ...replyOf(task), status: 'ready', approvedFiles: { ...task.approvedFiles, ...contents } };
}

function approve(task: TaskState, workflow: Workflow, input: { stage: string; now: string }): Transition {
  if (!atGate(task, input.stage)) {
    return ignored(task);
  }

  const approved =
    task.pathHold === undefined ? approveGate(task, workflow) : approvePaths(task, task.pathHold.contents);

  return { task: { ...approved, updatedAt: input.now }, effect: NO_EFFECT };
}

function split(task: TaskState, input: { stage: string; tasks: readonly string[]; now: string }): Transition {
  if (!atGate(task, input.stage)) {
    return ignored(task);
  }
  const { heldFeedback: _held, ...rest } = withoutRunFeedback(withoutGateMarkers(withoutBrainstorm(task)));

  return {
    task: { ...rest, status: 'split', note: `split into ${input.tasks.join(', ')}`, updatedAt: input.now },
    effect: NO_EFFECT,
  };
}

function message(task: TaskState, input: { text: string; now: string }): Transition {
  const { text, now } = input;
  const effect: InboxEffect = { kind: 'chat', text };
  const held = task.brainstorm?.held;
  if (held === undefined) {
    return { task, effect };
  }

  return { task: { ...task, brainstorm: { held: { next: held.next, talked: true } }, updatedAt: now }, effect };
}

function turnBrainstormOn(task: TaskState, now: string): Transition {
  if (TERMINAL_STATUSES.has(task.status) || task.brainstorm !== undefined) {
    return ignored(task);
  }

  return { task: { ...startBrainstorm(task), updatedAt: now }, effect: NO_EFFECT };
}

/** Ends the mode. A held task goes on as if it had not held, once its agent has taken in what the person said. */
function turnBrainstormOff(task: TaskState, workflow: Workflow, now: string): Transition {
  const { brainstorm } = task;
  if (brainstorm === undefined) {
    return ignored(task);
  }
  const rest = withoutBrainstorm(task);
  const { held } = brainstorm;
  if (held === undefined) {
    return { task: { ...rest, updatedAt: now }, effect: NO_EFFECT };
  }
  if (held.talked && hasCurrentStageSession(task)) {
    const { noChanges: _noChanges, ...open } = rest;

    return revise(open, { text: brainstormWrapUp(rest, held.next), now, answered: false });
  }

  return { task: { ...afterHold(rest, workflow, held.next), updatedAt: now }, effect: NO_EFFECT };
}

function afterHold(task: TaskState, workflow: Workflow, next: HoldNext): TaskState {
  switch (next) {
    case 'advance':
      return moveToNext(task, workflow);
    case 'gate':
      return { ...task, status: 'awaiting_gate' };
    case 'run':
      return { ...task, status: 'ready' };
  }
}

function applyEvent(task: TaskState, workflow: Workflow, input: { event: InboxEvent; now: string }): Transition {
  const { event, now } = input;
  switch (event.type) {
    case 'approve':
      return approve(task, workflow, { stage: event.stage, now });
    case 'split':
      return split(task, { stage: event.stage, tasks: event.tasks, now });
    case 'reply':
      return reply(task, workflow, {
        stage: event.stage,
        text: event.text,
        now,
        answered: event.answers !== undefined,
      });
    case 'message':
      return message(task, { text: event.text, now });
    case 'pause':
      // Inbox lines written before pauses recorded a source read "paused by user".
      return halt(task, holdNote('paused', event.source ?? 'user', event.reason), now);
    case 'stop':
      return halt(task, 'stopped by user', now);
    case 'resume': {
      const holding = holdFeedback(task, event.text);

      return event.from === undefined
        ? resume(holding, workflow, now)
        : resumeFrom(holding, workflow, { from: event.from, now });
    }
    case 'cancel':
      return cancel(task, event, now);
    case 'done':
      return end(task, workflow, { event, now });
    case 'rename':
      return { task: { ...task, title: event.title, updatedAt: now }, effect: NO_EFFECT };
    case 'brainstorm':
      return event.on ? turnBrainstormOn(task, now) : turnBrainstormOff(task, workflow, now);
  }
}

export const applyInboxEvent: ApplyInboxEvent = ({ task, workflow, event, now }) =>
  applyEvent(task, workflow, { event, now });
