import type { TaskState } from '../../tasks/task-state.js';

import { runsNoPersonas, type Stage } from '../../config/schema.js';
import { joinTexts } from '../join-texts.js';

/** Keeps the text for the next agent run, after any text held before. */
export function holdFeedback(task: TaskState, text: string | undefined): TaskState {
  return text === undefined ? task : { ...task, heldFeedback: joinTexts([task.heldFeedback, text]) };
}

/** Adds the held text to the feedback of the agent run that starts now. */
export function deliverHeldFeedback(task: TaskState): TaskState {
  const { heldFeedback, ...rest } = task;

  return heldFeedback === undefined
    ? task
    : { ...rest, pendingFeedback: joinTexts([task.pendingFeedback, heldFeedback]) };
}

/** The feedback the next persona run reads: failureFeedback, then pendingFeedback. */
export function runFeedback(task: Pick<TaskState, 'failureFeedback' | 'pendingFeedback'>): string | undefined {
  return joinTexts([task.failureFeedback, task.pendingFeedback]);
}

/** Drops both pendingFeedback and failureFeedback. */
export function withoutRunFeedback(task: TaskState): TaskState {
  const { pendingFeedback: _feedback, failureFeedback: _failure, ...rest } = task;

  return rest;
}

/** At a stage with no personas, moves pendingFeedback, a person's text, into heldFeedback; failureFeedback stays. */
export function holdCommandStageFeedback(task: TaskState, stage: Stage): TaskState {
  const { pendingFeedback, ...rest } = task;

  return !runsNoPersonas(stage) || pendingFeedback === undefined ? task : holdFeedback(rest, pendingFeedback);
}

export function undeliveredFeedbackNote(text: string): string {
  return `Message not delivered to an agent: ${text}`;
}
