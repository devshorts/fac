import type { HoldNext, TaskState } from '../tasks/task-state.js';

import { endBrainstormCommandLine } from '../engine/app/brainstorm-command-line.js';
import { hasCurrentStageSession } from '../engine/driver/stage/stage-session.js';
import { isQueued } from '../tasks/task-state.js';

type BrainstormingTask = Pick<TaskState, 'brainstorm' | 'id' | 'runs' | 'stage' | 'status'>;

const AFTER_HOLD: Readonly<Record<HoldNext, string>> = {
  gate: 'Its gate is open again.',
  advance: 'It goes on to the next stage.',
  run: 'It goes on with its current stage.',
};

/** True for a task that will hold later and for a held one, even before the engine records the mode on it. */
export function brainstormIsOn(task: Pick<TaskState, 'brainstorm' | 'status'>): boolean {
  return task.brainstorm !== undefined || task.status === 'brainstorming';
}

/** " (brainstorm)" after the status of a task that will hold later; '' for every other task. */
export function brainstormSuffix(task: Pick<TaskState, 'brainstorm' | 'status'>): string {
  return brainstormIsOn(task) && task.status !== 'brainstorming' ? ' (brainstorm)' : '';
}

/** Confirms that a task that has not started will hold. */
export function untilStopMessage(taskId: string): string {
  return `Brainstorm mode on for ${taskId}. It runs up to the workflow's brainstorm stop, then holds for a talk.`;
}

/** Confirms a toggle; `task` is the task just before it. */
export function brainstormMessage(task: BrainstormingTask, on: boolean): string {
  return on ? turnedOn(task) : turnedOff(task);
}

function turnedOn(task: BrainstormingTask): string {
  const { id, status } = task;
  if (task.brainstorm !== undefined) {
    return `${id} is already in brainstorm mode.`;
  }
  if (isQueued(task)) {
    return untilStopMessage(id);
  }

  return `Brainstorm mode on for ${id}. ${whenItHolds(status)}`;
}

function whenItHolds(status: TaskState['status']): string {
  switch (status) {
    case 'running':
      return 'It holds for a talk after the current turn.';
    case 'awaiting_gate':
      return 'Its gate closes until you end the brainstorm.';
    case 'awaiting_tasks':
    case 'ready':
      return 'It holds before its next run.';
    case 'blocked':
    case 'brainstorming':
    case 'cancelled':
    case 'done':
    case 'failed':
    case 'paused':
    case 'split':
      return `It stays ${status}; once resumed, it holds for a talk after its next run.`;
  }
}

function turnedOff(task: BrainstormingTask): string {
  const { id } = task;
  const held = task.brainstorm?.held;
  if (held === undefined) {
    return `Brainstorm mode off for ${id}. It no longer holds for a talk.`;
  }
  const revises = held.talked && hasCurrentStageSession(task);

  return `Ended the brainstorm of ${id}. ${revises ? 'Its stage runs once more to take in what you agreed.' : AFTER_HOLD[held.next]}`;
}

/** How to talk and how to end, for a held task; undefined for every other task. */
export function brainstormNote(task: BrainstormingTask): string | undefined {
  if (task.status !== 'brainstorming') {
    return undefined;
  }
  const end = `\`${endBrainstormCommandLine(task.id)}\``;

  const base = hasCurrentStageSession(task)
    ? `Held for a talk with its agent. Talk with \`fac say ${task.id} "<message>"\`; go on with ${end}.`
    : `Held at ${task.stage}, where no agent has a session to talk to. Go on with ${end}.`;

  const failure = task.brainstorm?.held?.deliveryFailure;

  return failure === undefined ? base : `${base} The last message did not reach its agent: ${failure}.`;
}
