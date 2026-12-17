import type { TaskState } from '../tasks/task-state.js';

/** Confirms a message sent to the current stage's agent; `task` is the task at the moment of sending. */
export function sentMessage(task: Pick<TaskState, 'id' | 'status'>): string {
  const sent = `Sent to ${task.id}.`;

  return task.status === 'awaiting_gate' ? `${sent} The gate stays open.` : sent;
}
