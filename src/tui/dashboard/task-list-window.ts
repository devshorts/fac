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

interface HeadingEntry {
  readonly kind: 'heading';
  readonly text: string;
}

interface TaskEntry {
  readonly kind: 'task';
  readonly row: DashboardRow;
  /** Place of the task among the tasks of the list. */
  readonly index: number;
}

interface FlatTaskEntry extends TaskEntry {
  readonly node?: undefined;
}

export interface GraphTaskEntry extends TaskEntry {
  readonly node: {
    /** The tree lines left of the task. */
    readonly prefix: string;
    /** Ids of the tasks it waits for besides the one it is drawn under. */
    readonly alsoWaitsFor: readonly string[];
    /** Id of the task this one is a part of; set when that task is done. */
    readonly parent?: string;
    readonly fold: TaskFold;
  };
}

/** One line of the flat list. */
export type FlatListEntry = FlatTaskEntry | HeadingEntry;

/** One line of the task list, in either mode. */
export type TaskListEntry = FlatListEntry | GraphTaskEntry;

/** The active group sits under the card title, so only the queue and done groups get a heading. */
const GROUP_HEADINGS: Readonly<Record<DashboardGroup, string | undefined>> = {
  active: undefined,
  queued: 'Queue',
  done: 'Done',
};

function headingBefore(rows: readonly DashboardRow[], index: number): HeadingEntry[] {
  const group = rows[index]?.group;
  if (group === undefined || rows[index - 1]?.group === group) {
    return [];
  }
  const text = GROUP_HEADINGS[group];

  return text === undefined ? [] : [{ kind: 'heading', text }];
}

/** Every task row in order, with a heading line where the queue and done groups start. */
export function taskListEntries(rows: readonly DashboardRow[]): FlatListEntry[] {
  return rows.flatMap((row, index) => [...headingBefore(rows, index), { kind: 'task' as const, row, index }]);
}

/** The entries that fit in `height` lines, scrolled so the task at `selectedIndex` stays in view. */
export function taskListWindow<Entry extends TaskListEntry>(
  entries: readonly Entry[],
  selectedIndex: number,
  height: number
): Entry[] {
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
