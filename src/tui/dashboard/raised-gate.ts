import type { TaskView } from '../../engine/engine-contracts.js';

function gatedIds(views: readonly TaskView[]): string[] {
  return views.filter(view => view.task.status === 'awaiting_gate').map(view => view.task.id);
}

/** The first hidden task that is awaiting_gate in `now` and was not in `before`. */
export function raisedHiddenGate(request: {
  readonly before: readonly TaskView[];
  readonly now: readonly TaskView[];
  readonly hiddenUnder: ReadonlyMap<string, string>;
}): string | undefined {
  const gatedBefore = new Set(gatedIds(request.before));

  return gatedIds(request.now).find(id => request.hiddenUnder.has(id) && !gatedBefore.has(id));
}
