import type { DashboardGroup, DashboardRow } from '../../views/task-order.js';

import { listWindowStart } from '../screen-layout.js';

/** One line of the task list: a group heading, or a task with its index in the dashboard rows. */
export type TaskListEntry =
  | { readonly kind: 'heading'; readonly text: string }
  | { readonly kind: 'task'; readonly row: DashboardRow; readonly index: number };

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
export function taskListWindow(rows: readonly DashboardRow[], selectedIndex: number, height: number): TaskListEntry[] {
  const entries = taskListEntries(rows);

  const selectedLine = Math.max(
    entries.findIndex(entry => entry.kind === 'task' && entry.index === selectedIndex),
    0
  );

  const start = listWindowStart(selectedLine, entries.length, height);

  return entries.slice(start, start + Math.max(height, 0));
}
