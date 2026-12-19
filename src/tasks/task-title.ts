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

export const TASK_TITLE_MAX = 72;

/** The one-line `fac new` call shown in examples and in the errors for a missing title or brief. */
export const NEW_TASK_EXAMPLE = 'fac new Fix login timeout';

/**
 * First non-empty line of `brief`, leading #s stripped, whitespace collapsed, cut to TASK_TITLE_MAX at a word boundary.
 * Throws a FactoryError that shows `example` when the brief has no text.
 */
export function deriveTaskTitle(brief: string, example: string): string {
  const line = brief
    .split('\n')
    .map(raw =>
      raw
        .replace(/^\s*#+/, '')
        .replaceAll(/\s+/g, ' ')
        .trim()
    )
    .find(text => text !== '');

  if (line === undefined) {
    throw new FactoryError(`A task needs a brief, e.g. ${example}`);
  }

  return shortened(line);
}

function shortened(line: string): string {
  if (line.length <= TASK_TITLE_MAX) {
    return line;
  }
  const lastSpace = line.lastIndexOf(' ', TASK_TITLE_MAX);

  return lastSpace >= TASK_TITLE_MAX / 2 ? line.slice(0, lastSpace) : line.slice(0, TASK_TITLE_MAX);
}

/** Title of the last rename event, else `title`. */
export function latestTitle(title: string, events: readonly InboxEvent[]): string {
  return events.findLast(event => event.type === 'rename')?.title ?? title;
}

/** The title the task should have: the newest rename in its whole inbox, saved or not, else its current title. */
export function requestedTitle(store: Pick<TaskStore, 'readInbox'>, task: Pick<TaskState, 'id' | 'title'>): string {
  return latestTitle(task.title, store.readInbox(task.id, 0).events);
}
