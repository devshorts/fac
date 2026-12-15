import type { TaskView } from '../engine/engine-contracts.js';
import { orderQueue, waitsFor } from '../queue/task-queue.js';
import { isQueued, type TaskState } from '../tasks/task-state.js';
import { queueMarkers } from './task-labels.js';

export type DashboardGroup = 'active' | 'queued' | 'done';

/** What the status column shows for a queued task instead of its status. */
export type QueueStatus = 'queued' | 'waiting' | 'held';

export interface DashboardRow {
  view: TaskView;
  group: DashboardGroup;
  /** 1-based place in the queue; set on queued rows only. */
  queuePosition?: number;
  queueStatus?: QueueStatus;
  /** Why a queued task does not start, e.g. "waits for T-008; held by cli"; absent when it is eligible. */
  queueMarker?: string;
}

function groupOf(view: TaskView): DashboardGroup {
  if (view.task.status === 'done') return 'done';
  return isQueued(view.task) ? 'queued' : 'active';
}

function activeRank(view: TaskView): number {
  if (view.needsYou) return 0;
  return view.task.status === 'running' ? 1 : 2;
}

function byId(a: TaskView, b: TaskView): number {
  return a.task.id < b.task.id ? -1 : 1;
}

function activeRows(views: readonly TaskView[]): DashboardRow[] {
  return views
    .toSorted((a, b) => activeRank(a) - activeRank(b) || byId(a, b))
    .map((view) => ({ view, group: 'active' }));
}

function queuedRows(views: readonly TaskView[], tasks: ReadonlyMap<string, TaskState>): DashboardRow[] {
  const viewOf = new Map(views.map((view) => [view.task.id, view]));
  return orderQueue(views.map((view) => view.task)).flatMap((task, index) => {
    const view = viewOf.get(task.id);
    if (view === undefined) return [];
    const waits = waitsFor(task, tasks);
    const markers = queueMarkers({ waitsFor: waits, ...(task.hold === undefined ? {} : { hold: task.hold }) });
    const queueStatus: QueueStatus = task.hold !== undefined ? 'held' : waits.length > 0 ? 'waiting' : 'queued';
    return [
      {
        view,
        group: 'queued' as const,
        queuePosition: index + 1,
        queueStatus,
        ...(markers.length === 0 ? {} : { queueMarker: markers.join('; ') }),
      },
    ];
  });
}

/**
 * The dashboard list: active tasks (needs-you, then running, then the rest, each by id), then queued tasks in
 * queue order numbered 1..n, then done tasks by id when showDone. Every view lands in exactly one group.
 */
export function dashboardRows(views: readonly TaskView[], showDone: boolean): DashboardRow[] {
  const tasks = new Map(views.map((view) => [view.task.id, view.task]));
  const inGroup = (group: DashboardGroup) => views.filter((view) => groupOf(view) === group);
  const done: DashboardRow[] = showDone ? inGroup('done').toSorted(byId).map((view) => ({ view, group: 'done' })) : [];
  return [...activeRows(inGroup('active')), ...queuedRows(inGroup('queued'), tasks), ...done];
}
