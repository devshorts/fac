import type { QueuedTaskView, TaskView } from '../engine/engine-contracts.js';

import { queueEntries, queueStatus, type QueueStatus } from '../queue/task-queue.js';
import { isQueued, TERMINAL_STATUSES } from '../tasks/task-state.js';
import { brainstormSuffix } from './brainstorm-text.js';
import { dependencyWaitLabel, queueMarkers, statusLabel } from './task-labels.js';

/** done holds done, cancelled and split tasks. */
export type DashboardGroup = 'active' | 'done' | 'queued';

export interface DashboardRow {
  view: TaskView;
  group: DashboardGroup;
  /** 1-based place in the queue; set on queued rows only. */
  queuePosition?: number;
  queueStatus?: QueueStatus;
  /** Why a queued or waiting task does not go on, e.g. "waits for T-008; held by cli"; absent when nothing holds it. */
  waitMarker?: string;
}

/** The status word of a row: the queue status of a queued task, e.g. "held (brainstorm)", or else its own status. */
export function rowStatusLabel(row: DashboardRow): string {
  return row.queueStatus === undefined ? statusLabel(row.view) : `${row.queueStatus}${brainstormSuffix(row.view.task)}`;
}

function groupOf(view: TaskView): DashboardGroup {
  if (TERMINAL_STATUSES.has(view.task.status)) {
    return 'done';
  }

  return isQueued(view.task) ? 'queued' : 'active';
}

function activeRank(view: TaskView): number {
  if (view.needsYou) {
    return 0;
  }

  return view.task.status === 'running' ? 1 : 2;
}

function byId(a: TaskView, b: TaskView): number {
  return a.task.id < b.task.id ? -1 : 1;
}

function activeRows(views: readonly TaskView[]): DashboardRow[] {
  return views.toSorted((a, b) => activeRank(a) - activeRank(b) || byId(a, b)).map(activeRow);
}

function activeRow(view: TaskView): DashboardRow {
  const waitMarker = dependencyWaitLabel(view);

  return { view, group: 'active', ...(waitMarker === undefined ? {} : { waitMarker }) };
}

function queuedRows(views: readonly TaskView[]): DashboardRow[] {
  const viewOf = new Map(views.map(view => [view.task.id, view]));

  return queueEntries(views.map(view => view.task)).flatMap(entry => {
    const view = viewOf.get(entry.task.id);
    if (view === undefined) {
      return [];
    }
    const markers = queueMarkers(entry);

    return [
      {
        view,
        group: 'queued' as const,
        queuePosition: entry.position,
        queueStatus: queueStatus(entry),
        ...(markers.length === 0 ? {} : { waitMarker: markers.join('; ') }),
      },
    ];
  });
}

/** The queue entry of one task; undefined when it is not queued. */
export function findQueued(queue: readonly QueuedTaskView[], taskId: string): QueuedTaskView | undefined {
  return queue.find(entry => entry.view.task.id === taskId);
}

/**
 * The dashboard list: active tasks (needs-you, then running, then the rest, each by id), then queued tasks in
 * queue order numbered 1..n, then done, cancelled and split tasks by id when showDone. Every view lands in exactly one group.
 */
export function dashboardRows(views: readonly TaskView[], showDone: boolean): DashboardRow[] {
  const inGroup = (group: DashboardGroup) => views.filter(view => groupOf(view) === group);

  const done: DashboardRow[] = showDone
    ? inGroup('done')
        .toSorted(byId)
        .map(view => ({ view, group: 'done' }))
    : [];

  return [...activeRows(inGroup('active')), ...queuedRows(views), ...done];
}
