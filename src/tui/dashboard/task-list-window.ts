import type { DashboardGroup, DashboardRow } from '../../views/task-order.js';

import { listWindow } from '../screen-layout.js';

/** Whether the task of a graph row can hide others, and what it hides while collapsed. */
export type TaskFold =
  | { readonly kind: 'none' }
  | { readonly kind: 'expanded' }
  | {
      readonly kind: 'collapsed';
      readonly hiddenCount: number;
      /** A hidden task needs a person. */
      readonly needsYou: boolean;
    };

/** One line of the task list. */
export type TaskListEntry =
  | { readonly kind: 'heading'; readonly text: string }
  | {
      readonly kind: 'task';
      readonly row: DashboardRow;
      /** Place of the task among the tasks of the list. */
      readonly index: number;
      /** Set in the graph only. */
      readonly node?: {
        /** The tree lines left of the task. */
        readonly prefix: string;
        /** Ids of the tasks it waits for besides the one it is drawn under. */
        readonly alsoWaitsFor: readonly string[];
        /** Id of the task this one is a part of; set when that task is done. */
        readonly parent?: string;
        readonly fold: TaskFold;
      };
    };

/** The active group sits under the card title, so only the queue and done groups get a heading. */
const GROUP_HEADINGS: Readonly<Record<DashboardGroup, string | undefined>> = {
  active: undefined,
  queued: 'Queue',
  done: 'Done',
};

function headingBefore(rows: readonly DashboardRow[], index: number): TaskListEntry[] {
  const group = rows[index]?.group;
  if (group === undefined || rows[index - 1]?.group === group) {
    return [];
  }
  const text = GROUP_HEADINGS[group];

  return text === undefined ? [] : [{ kind: 'heading', text }];
}

/** Every task row in order, with a heading line where the queue and done groups start. */
export function taskListEntries(rows: readonly DashboardRow[]): TaskListEntry[] {
  return rows.flatMap((row, index) => [...headingBefore(rows, index), { kind: 'task' as const, row, index }]);
}

/** The entries that fit in `height` lines, scrolled so the task at `selectedIndex` stays in view. */
export function taskListWindow(
  entries: readonly TaskListEntry[],
  selectedIndex: number,
  height: number
): TaskListEntry[] {
  return listWindow(entries, entry => entry.kind === 'task' && entry.index === selectedIndex, height);
}

/**
 * Lines from the top of the list through its last running task, plus one for the queue heading when tasks are queued;
 * 0 when nothing runs.
 */
export function runningListLines(rows: readonly DashboardRow[]): number {
  const lastRunning = taskListEntries(rows).findLastIndex(
    entry => entry.kind === 'task' && entry.row.view.task.status === 'running'
  );

  if (lastRunning < 0) {
    return 0;
  }

  return lastRunning + 1 + (rows.some(row => row.group === 'queued') ? 1 : 0);
}
