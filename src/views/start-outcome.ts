import type { AnswerResult, StartOutcome } from '../engine/engine-contracts.js';
import type { TaskState } from '../tasks/task-state.js';

/** `text`, then that the task still waits when it did not start. */
export function withStartOutcome(text: string, outcome: StartOutcome): string {
  return outcome === 'started' ? text : `${text} It goes on once a slot is free and its turn comes.`;
}

/** What a plain resume did; `task` is the task before it. */
export function resumedText(task: Pick<TaskState, 'id' | 'status'>, outcome: StartOutcome): string {
  const verb = task.status === 'ready' && outcome === 'started' ? 'Started' : 'Resumed';

  return withStartOutcome(`${verb} ${task.id}.`, outcome);
}

export function answeredText(taskId: string, result: AnswerResult): string {
  const text = result.settles
    ? `Answered ${taskId}; the stage revises once, then the task goes past the gate unless fac holds it.`
    : `Sent notes to ${taskId}; the stage revises, and its gate decides again whether the task waits.`;

  return withStartOutcome(text, result.outcome);
}
