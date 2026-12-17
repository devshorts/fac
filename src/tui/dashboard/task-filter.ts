import type { DashboardRow } from '../../views/task-order.js';

import { containsText } from '../text-search.js';

/**
 * The rows whose task id or title contains `text`, ignoring case and spaces around it; every row for empty text.
 * Rows keep their order and queue numbers.
 */
export function filterRows(rows: readonly DashboardRow[], text: string): readonly DashboardRow[] {
  return rows.filter(({ view: { task } }) => containsText([task.id, task.title], text));
}
