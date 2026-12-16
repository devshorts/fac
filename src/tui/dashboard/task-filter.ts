import type { DashboardRow } from '../../views/task-order.js';

/**
 * The rows whose task id or title contains `text`, ignoring case and spaces around it; every row for empty text.
 * Rows keep their order and queue numbers.
 */
export function filterRows(rows: readonly DashboardRow[], text: string): readonly DashboardRow[] {
  const wanted = text.trim().toLowerCase();

  return rows.filter(({ view: { task } }) => [task.id, task.title].some(value => value.toLowerCase().includes(wanted)));
}
