import type { TaskState } from '../../tasks/task-state.js';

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
