import { loopTarget, type Gate, type Workflow } from '../config/schema.js';
import type { InboxEvent, TaskState } from '../tasks/task-state.js';
import type { ApplyInboxEvent, ApplyStageResult, InboxEffect, StageResult } from './engine-contracts.js';
import { nextStage, requireStage } from './stage-lookup.js';

type Transition = { task: TaskState; effect: InboxEffect };

const NO_EFFECT: InboxEffect = { kind: 'none' };

function advance(task: TaskState, workflow: Workflow): TaskState {
  const next = nextStage(workflow, task.stage);
  const { note: _note, pendingFeedback: _feedback, ...rest } = task;
  if (next === undefined) {
    return { ...rest, status: 'done' };
  }
  return { ...rest, stage: next.name, status: 'ready' };
}

/** Moves past a stage that did not run; note and pendingFeedback wait for the next stage that does. */
function skipPast(task: TaskState, workflow: Workflow): TaskState {
  const next = nextStage(workflow, task.stage);
  return next === undefined ? { ...task, status: 'done' } : { ...task, stage: next.name, status: 'ready' };
}

function awaitGate(task: TaskState, notes: { stageNote?: string; gateNote?: string }): TaskState {
  const { pendingFeedback: _feedback, ...rest } = task;
  const note = notes.stageNote ?? `Approve or reply to continue past "${task.stage}"`;
  return { ...rest, status: 'awaiting_gate', note: notes.gateNote === undefined ? note : `${note}. ${notes.gateNote}` };
}

/** Whether a passing stage stops at its gate: human always, if-needed unless the persona said NEEDS_HUMAN: NO. */
export function waitsAtGate(gate: Gate, needsHuman: boolean | undefined): boolean {
  return gate === 'human' || (gate === 'if-needed' && needsHuman !== false);
}

function applyPass(task: TaskState, workflow: Workflow, result: Extract<StageResult, { kind: 'pass' }>): TaskState {
  const gate = requireStage(workflow, task.stage).gate;
  const passed = { ...task, conflictLoops: { ...task.conflictLoops, [task.stage]: 0 } };
  return waitsAtGate(gate, result.needsHuman) ? awaitGate(passed, result) : advance(passed, workflow);
}

type LoopTarget = NonNullable<ReturnType<typeof loopTarget>>;

/** Which per-stage counter a loop-back spends, its cap, and the note written when the cap is exceeded. */
interface LoopBudget {
  counter: 'loops' | 'conflictLoops';
  cap: (target: LoopTarget) => number;
  blockedNote: (count: number) => string;
}

function loopBack(task: TaskState, workflow: Workflow, input: { budget: LoopBudget; reason: string; failureContext: string }): TaskState {
  const target = loopTarget(requireStage(workflow, task.stage));
  if (target === undefined) {
    return { ...task, status: 'blocked', note: input.reason };
  }

  const { counter, cap, blockedNote } = input.budget;
  const count = (task[counter][task.stage] ?? 0) + 1;
  const spent = { [counter]: { ...task[counter], [task.stage]: count } };
  if (count > cap(target)) {
    return { ...task, ...spent, status: 'blocked', note: blockedNote(count) };
  }

  const { note: _note, ...rest } = task;
  return { ...rest, ...spent, stage: target.onFail, status: 'ready', pendingFeedback: input.failureContext };
}

function applyFail(task: TaskState, workflow: Workflow, result: Extract<StageResult, { kind: 'fail' }>): TaskState {
  const budget: LoopBudget = {
    counter: 'loops',
    cap: (target) => target.maxLoops,
    blockedNote: (count) => `${result.reason} (failed ${count} times)`,
  };
  return loopBack(task, workflow, { budget, reason: result.reason, failureContext: result.failureContext });
}

function applyConflict(task: TaskState, workflow: Workflow, result: Extract<StageResult, { kind: 'conflict' }>): TaskState {
  const budget: LoopBudget = {
    counter: 'conflictLoops',
    cap: (target) => target.conflictLoops,
    blockedNote: (count) => `rebase conflict persisted after ${count} attempts; conflicting files: ${result.files.join(', ')}`,
  };
  return loopBack(task, workflow, { budget, reason: result.reason, failureContext: result.failureContext });
}

function applyResult(task: TaskState, workflow: Workflow, result: StageResult): TaskState {
  switch (result.kind) {
    case 'pass':
      return applyPass(task, workflow, result);
    case 'fail':
      return applyFail(task, workflow, result);
    case 'conflict':
      return applyConflict(task, workflow, result);
    case 'error':
      return { ...task, status: 'failed', note: result.reason };
    case 'stopped':
      return { ...task, status: 'paused', note: 'stopped by user' };
    case 'skipped':
      return skipPast(task, workflow);
  }
}

export const applyStageResult: ApplyStageResult = ({ task, workflow, result, now }) => ({
  ...applyResult(task, workflow, result),
  updatedAt: now,
});

function ignored(task: TaskState): Transition {
  return { task, effect: NO_EFFECT };
}

function atGate(task: TaskState, stage: string): boolean {
  return task.status === 'awaiting_gate' && task.stage === stage;
}

function revise(task: TaskState, text: string, now: string): Transition {
  const { note: _note, ...rest } = task;
  return { task: { ...rest, status: 'ready', pendingFeedback: text, updatedAt: now }, effect: { kind: 'revise', text } };
}

function halt(task: TaskState, note: string, now: string): Transition {
  if (task.status !== 'ready' && task.status !== 'running') {
    return ignored(task);
  }
  return { task: { ...task, status: 'paused', note, updatedAt: now }, effect: NO_EFFECT };
}

/** Inbox lines written before pauses recorded a source read "paused by user". */
function pauseNote(event: Extract<InboxEvent, { type: 'pause' }>): string {
  const by = `paused by ${event.source ?? 'user'}`;
  return event.reason === undefined ? by : `${by}: ${event.reason}`;
}

function resume(task: TaskState, now: string): Transition {
  if (task.status !== 'paused' && task.status !== 'blocked' && task.status !== 'failed') {
    return ignored(task);
  }
  const { note: _note, ...rest } = task;
  const loops = { ...task.loops, [task.stage]: 0 };
  const conflictLoops = { ...task.conflictLoops, [task.stage]: 0 };
  return { task: { ...rest, loops, conflictLoops, status: 'ready', updatedAt: now }, effect: NO_EFFECT };
}

function approve(task: TaskState, workflow: Workflow, input: { stage: string; now: string }): Transition {
  if (!atGate(task, input.stage)) {
    return ignored(task);
  }
  return { task: { ...advance(task, workflow), updatedAt: input.now }, effect: NO_EFFECT };
}

function message(task: TaskState, text: string, now: string): Transition {
  if (task.status === 'awaiting_gate') {
    return revise(task, text, now);
  }
  return { task, effect: { kind: 'chat', text } };
}

function applyEvent(task: TaskState, workflow: Workflow, input: { event: InboxEvent; now: string }): Transition {
  const { event, now } = input;
  switch (event.type) {
    case 'approve':
      return approve(task, workflow, { stage: event.stage, now });
    case 'reply':
      return atGate(task, event.stage) ? revise(task, event.text, now) : ignored(task);
    case 'message':
      return message(task, event.text, now);
    case 'pause':
      return halt(task, pauseNote(event), now);
    case 'stop':
      return halt(task, 'stopped by user', now);
    case 'resume':
      return resume(task, now);
  }
}

export const applyInboxEvent: ApplyInboxEvent = ({ task, workflow, event, now }) =>
  applyEvent(task, workflow, { event, now });
