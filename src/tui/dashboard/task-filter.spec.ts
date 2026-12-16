import { describe, expect, it } from 'vitest';

import { taskView } from '../../testing/fake-factory-app.js';
import { type DashboardRow, dashboardRows } from '../../views/task-order.js';
import { filterRows } from './task-filter.js';

function titled(id: string, title: string, queueRank?: string) {
  const view = taskView(id, queueRank === undefined ? { status: 'running' } : { status: 'ready', queueRank });

  return { ...view, task: { ...view.task, title } };
}

const ROWS: readonly DashboardRow[] = dashboardRows(
  [
    titled('T-001', 'Export sessions'),
    titled('T-002', 'Read *.yaml files', 'a0'),
    titled('T-003', 'Fix the Dashboard', 'a1'),
    titled('T-013', 'Import sessions', 'a2'),
  ],
  false
);

describe('filterRows', () => {
  it.each([
    { name: 'the id', text: 'T-002', ids: ['T-002'] },
    { name: 'part of the id, in list order', text: '3', ids: ['T-003', 'T-013'] },
    { name: 'the title', text: 'Export sessions', ids: ['T-001'] },
    { name: 'an id in another case', text: 't-001', ids: ['T-001'] },
    { name: 'a title in another case', text: 'fix the dashBOARD', ids: ['T-003'] },
    { name: 'the middle of a word', text: 'port', ids: ['T-001', 'T-013'] },
    { name: 'a literal star and dot', text: '*.y', ids: ['T-002'] },
    { name: 'no task for a regex that would match all', text: '.*', ids: [] },
    { name: 'text with spaces around it', text: '  export  ', ids: ['T-001'] },
    { name: 'every task for empty text', text: '', ids: ['T-001', 'T-002', 'T-003', 'T-013'] },
    { name: 'every task for spaces only', text: '  ', ids: ['T-001', 'T-002', 'T-003', 'T-013'] },
    { name: 'no task', text: 'nothing like it', ids: [] },
  ])('matches $name', ({ text, ids }) => {
    expect(filterRows(ROWS, text).map(row => row.view.task.id)).toEqual(ids);
  });

  it('keeps the queue number of a matching row', () => {
    expect(filterRows(ROWS, 'import').map(row => row.queuePosition)).toEqual([3]);
  });
});
