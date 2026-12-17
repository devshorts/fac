import { describe, expect, it } from 'vitest';

import { taskView } from '../../testing/fake-factory-app.js';
import { type DashboardRow, dashboardRows } from '../../views/task-order.js';
import { runningListLines, taskListEntries, type TaskListEntry, taskListWindow } from './task-list-window.js';

function entryText(entry: TaskListEntry): string {
  switch (entry.kind) {
    case 'heading':
      return `# ${entry.text}`;
    case 'link':
      return entry.lanes;
    case 'task':
      return entry.row.view.task.id;
  }
}

/** Running T-001, queued T-002 and T-003, done T-004. */
function groupedRows(): DashboardRow[] {
  return dashboardRows(
    [
      taskView('T-001', { status: 'running' }),
      taskView('T-002', { status: 'ready', queueRank: 'a0' }),
      taskView('T-003', { status: 'ready', queueRank: 'a1' }),
      taskView('T-004', { status: 'done' }),
    ],
    true
  );
}

describe('taskListEntries', () => {
  it('opens the queue and done groups with a heading and leaves the active group bare', () => {
    expect(taskListEntries(groupedRows()).map(entryText)).toEqual([
      'T-001',
      '# Queue',
      'T-002',
      'T-003',
      '# Done',
      'T-004',
    ]);
  });

  it('numbers each task entry with its index in the rows', () => {
    const indexes = taskListEntries(groupedRows()).flatMap(entry => (entry.kind === 'task' ? [entry.index] : []));

    expect(indexes).toEqual([0, 1, 2, 3]);
  });
});

describe('taskListWindow', () => {
  it('shows every entry when they fit', () => {
    expect(taskListWindow(taskListEntries(groupedRows()), 0, 10).map(entryText)).toEqual([
      'T-001',
      '# Queue',
      'T-002',
      'T-003',
      '# Done',
      'T-004',
    ]);
  });

  it('scrolls so the selected task is the last line when it would fall below the window', () => {
    expect(taskListWindow(taskListEntries(groupedRows()), 3, 3).map(entryText)).toEqual(['T-003', '# Done', 'T-004']);
  });

  it('keeps the window at the top while the selected task fits', () => {
    expect(taskListWindow(taskListEntries(groupedRows()), 1, 3).map(entryText)).toEqual(['T-001', '# Queue', 'T-002']);
  });

  it('shows nothing in a window with no lines', () => {
    expect(taskListWindow(taskListEntries(groupedRows()), 0, 0)).toEqual([]);
  });
});

describe('runningListLines', () => {
  const NEEDS_YOU = taskView('T-001', { status: 'awaiting_gate' });
  const RUNNING = taskView('T-002', { status: 'running' });
  const PAUSED = taskView('T-003', { status: 'paused' });
  const QUEUED = taskView('T-004', { status: 'ready', queueRank: 'a0' });

  it.each([
    {
      name: 'the lines through the last running task and the queue heading',
      views: [NEEDS_YOU, RUNNING, PAUSED, QUEUED],
      lines: 3,
    },
    { name: 'no line for a queue that is not there', views: [NEEDS_YOU, RUNNING, PAUSED], lines: 2 },
    { name: 'nothing when no task runs', views: [NEEDS_YOU, PAUSED, QUEUED], lines: 0 },
  ])('counts $name', ({ views, lines }) => {
    expect(runningListLines(dashboardRows(views, true))).toBe(lines);
  });
});
