import type { FactoryAppApi, NewTaskResult } from '../../engine/engine-contracts.js';

import { findQueued } from '../../views/task-order.js';

/** What `fac new` and `fac onboard` print after creating a task: how to watch it, or where it waits in the queue. */
export function newTaskNextLine(app: FactoryAppApi, result: NewTaskResult): string {
  const id = result.task.id;
  if (result.started) {
    return `Driver started; watch with \`fac\` or \`fac logs ${id} -f\`.`;
  }

  const entry = findQueued(app.queue(), id);
  const position = `Queued at position ${entry?.position ?? '?'}`;
  if (entry?.hold !== undefined) {
    return `${position}, held; run \`fac queue release ${id}\` or \`fac resume ${id}\` to start it.`;
  }
  if (entry !== undefined && entry.waitsFor.length > 0) {
    return `${position}; waits for ${entry.waitsFor.join(', ')}.`;
  }

  return `${position}; it starts when a slot is free.`;
}
