import type { Workflow } from '../../config/schema.js';
import type { HoldNext, InboxEvent, TaskState } from '../../tasks/task-state.js';
import type { StageResult } from '../engine-contracts.js';

import { brainstormStopIndex } from '../../config/schema.js';
import { isQueued, withoutHeldSince } from '../../tasks/task-state.js';
import { stageIndex } from '../workflow/stage-lookup.js';
import { stageSkipReason } from '../workflow/stage-skip.js';
import { runFeedback } from './held-feedback.js';

/** Feedback of the run that ends a brainstorm in which the person talked. Names no stage, persona or file. */
export const BRAINSTORM_WRAP_UP =
  'The talk about your work is over, and the task goes on from here. Bring your output files in line with what was ' +
  'agreed in this conversation: keep what already matches and change nothing else. Write each of them again, also one ' +
  'that needs no change, because files this run does not write count as missing. Then end with the same signals as a ' +
  'normal run of this stage.';

/** Ends a talk while work is still open: asks the agent to do it as agreed, without "change nothing else". */
export const BRAINSTORM_OPEN_WORK_WRAP_UP =
  'The talk about your work is over, and the task goes on from here. Finish the open work above as agreed in this ' +
  'conversation, and bring your output files in line with it. Write each of them again, also one that needs no ' +
  'change, because files this run does not write count as missing. Then end with the same signals as a normal run of ' +
  'this stage.';

/** BRAINSTORM_OPEN_WORK_WRAP_UP when next is 'run' or runFeedback is set, else BRAINSTORM_WRAP_UP. */
export function brainstormWrapUp(task: Pick<TaskState, 'failureFeedback' | 'pendingFeedback'>, next: HoldNext): string {
  return next === 'run' || runFeedback(task) !== undefined ? BRAINSTORM_OPEN_WORK_WRAP_UP : BRAINSTORM_WRAP_UP;
}

export function withoutBrainstorm(task: TaskState): TaskState {
  const { brainstorm: _brainstorm, ...rest } = task;

  return rest;
}

function held(task: TaskState, next: HoldNext): TaskState {
  return { ...task, status: 'brainstorming', brainstorm: { held: { next, talked: false } } };
}

/** What a running task becomes when its inbox turns the mode on ({}, unless already on) or off; the last event wins. */
export function withBrainstormRequests(task: TaskState, events: readonly InboxEvent[]): TaskState {
  return events.reduce((current, event) => {
    if (event.type !== 'brainstorm') {
      return current;
    }
    if (!event.on) {
      return withoutBrainstorm(current);
    }

    return current.brainstorm === undefined ? { ...current, brainstorm: {} } : current;
  }, task);
}

/** Whether the stage is at or past the stop, or the task skips every stage from here to the stop. */
function reachesStop(stage: string, applied: TaskState, workflow: Workflow): boolean {
  const ahead = workflow.stages.slice(stageIndex(workflow, stage) + 1, brainstormStopIndex(workflow) + 1);

  return ahead.every(candidate => stageSkipReason({ stage: candidate, task: applied }) !== undefined);
}

/**
 * `applied` is the normal transition of `task` by `result`; returns it held when a hold is due, else unchanged. After a
 * pass the held task stays at the stage that ran but keeps what `applied` settled, so ending the hold can move it on
 * again: settling a low-effort fix or trimming a conflict fix a second time changes nothing.
 */
export function holdAfterResult(input: {
  task: TaskState;
  applied: TaskState;
  workflow: Workflow;
  result: StageResult;
}): TaskState {
  const { task, applied, workflow, result } = input;
  const { brainstorm } = task;
  if (brainstorm === undefined || (applied.status !== 'ready' && applied.status !== 'awaiting_gate')) {
    return applied;
  }

  switch (result.kind) {
    case 'pass':
    case 'no-changes': {
      const due = brainstorm.untilStop === undefined || reachesStop(task.stage, applied, workflow);
      const next = applied.status === 'awaiting_gate' ? 'gate' : 'advance';

      return due ? held({ ...applied, stage: task.stage }, next) : applied;
    }
    case 'fail':
    case 'conflict':
    case 'error':
      return brainstorm.untilStop === undefined ? held(applied, 'run') : applied;
    case 'blocked':
    case 'limit':
    case 'path-hold':
    case 'skipped':
    case 'stopped':
      return applied;
  }
}

/** Turns the mode on for a task that no stage is running for. */
export function startBrainstorm(task: TaskState): TaskState {
  if (isQueued(task)) {
    return { ...task, brainstorm: { untilStop: true } };
  }

  switch (task.status) {
    case 'awaiting_gate':
      return held(task, 'gate');
    case 'awaiting_tasks':
    case 'ready':
      return held(withoutHeldSince(task), 'run');
    case 'blocked':
    case 'brainstorming':
    case 'cancelled':
    case 'done':
    case 'failed':
    case 'paused':
    case 'running':
    case 'split':
      return { ...task, brainstorm: {} };
  }
}
