import type { InboxEvent } from './task-state.js';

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
