import type { TaskState } from '../../tasks/task-state.js';

import { personaEntries, type Stage } from '../../config/schema.js';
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

/** At a stage with no personas, moves pendingFeedback (unless it is lastFailure.context) into heldFeedback. */
export function holdCommandStageFeedback(task: TaskState, stage: Stage): TaskState {
  const { pendingFeedback, ...rest } = task;
  if (personaEntries(stage).length > 0 || pendingFeedback === undefined) {
    return task;
  }

  return pendingFeedback === task.lastFailure?.context ? task : holdFeedback(rest, pendingFeedback);
}

export function undeliveredFeedbackNote(text: string): string {
  return `Message not delivered to an agent: ${text}`;
}
