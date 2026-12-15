import type { TaskView } from '../engine/engine-contracts.js';

function rank(view: TaskView): number {
  if (view.needsYou) {
    return 0;
  }
  if (view.task.status === 'running') {
    return 1;
  }
  return 2;
}

/** Needs-you first, then running, then the rest, each group by id. Done tasks are hidden unless showDone. */
export function orderTasks(views: readonly TaskView[], showDone: boolean): TaskView[] {
  const visible = views.filter((view) => showDone || view.task.status !== 'done');
  return visible.toSorted((a, b) => rank(a) - rank(b) || a.task.id.localeCompare(b.task.id));
}
