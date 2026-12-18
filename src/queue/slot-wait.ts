import { type InboxEvent, isQueued, RESUMABLE_STATUSES, type TaskState } from '../tasks/task-state.js';

type RestingTask = Pick<TaskState, 'runs' | 'stage' | 'status'>;

function letsGoOn(task: RestingTask, event: InboxEvent): boolean {
  if (event.type === 'approve' || event.type === 'reply') {
    return task.status === 'awaiting_gate' && event.stage === task.stage;
  }

  return event.type === 'resume' && (RESUMABLE_STATUSES.has(task.status) || isStarted(task));
}

/** ready or running, and out of the queue: without a driver it goes on only after a resume. */
function isStarted(task: RestingTask): boolean {
  return (task.status === 'ready' || task.status === 'running') && !isQueued(task);
}

/**
 * Whether an unread event lets the task go on, so that it lacks only a slot and a driver: an approval or a reply for the
 * gate it waits at, or a resume of a paused, blocked or failed task or of a started one whose driver died. False when a
 * cancel is unread, because the canceller ends the task. Says nothing about a live driver.
 */
export function waitsForSlot(task: RestingTask, unread: readonly InboxEvent[]): boolean {
  return !unread.some(event => event.type === 'cancel') && unread.some(event => letsGoOn(task, event));
}
