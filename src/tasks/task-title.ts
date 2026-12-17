import type { InboxEvent, TaskState } from './task-state.js';
import type { TaskStore } from './task-store.js';

import { FactoryError } from '../engine/errors.js';

/** Trims; throws a FactoryError that shows `example` when the title is blank. */
export function requireTaskTitle(raw: string, example: string): string {
  const title = raw.trim();
  if (title === '') {
    throw new FactoryError(`A task needs a title, e.g. ${example}`);
  }

  return title;
}

/** Title of the last rename event, else `title`. */
export function latestTitle(title: string, events: readonly InboxEvent[]): string {
  return events.findLast(event => event.type === 'rename')?.title ?? title;
}

/** The title the task should have: the newest rename in its whole inbox, saved or not, else its current title. */
export function requestedTitle(store: Pick<TaskStore, 'readInbox'>, task: Pick<TaskState, 'id' | 'title'>): string {
  return latestTitle(task.title, store.readInbox(task.id, 0).events);
}
