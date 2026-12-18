import { describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { TaskStatus } from '../tasks/task-state.js';

import { taskView } from '../testing/fake-factory-app.js';
import { compareTaskIds, nextTaskListSort, taskComparator, type TaskListSort } from './task-sort.js';

function titled(id: string, title: string): TaskView {
  const view = taskView(id, { status: 'ready' });

  return { ...view, task: { ...view.task, title } };
}

function ids(views: readonly TaskView[]): string[] {
  return views.map(view => view.task.id);
}

describe('compareTaskIds', () => {
  it('orders T-2 before T-10', () => {
    expect(['T-10', 'T-2', 'T-1000', 'T-999'].toSorted(compareTaskIds)).toEqual(['T-2', 'T-10', 'T-999', 'T-1000']);
  });
});

describe('taskComparator', () => {
  it('sorts by task number with id', () => {
    const views = [titled('T-10', 'a'), titled('T-2', 'b')];

    expect(ids(views.toSorted(taskComparator('id')))).toEqual(['T-2', 'T-10']);
  });

  it('title sort ignores case and breaks ties by id', () => {
    const views = [titled('T-3', 'beta'), titled('T-2', 'Alpha'), titled('T-1', 'alpha')];

    expect(ids(views.toSorted(taskComparator('title')))).toEqual(['T-1', 'T-2', 'T-3']);
  });

  it('status sort follows TaskStatusSchema order and breaks ties by id', () => {
    const statuses: Array<[string, TaskStatus]> = [
      ['T-1', 'failed'],
      ['T-3', 'ready'],
      ['T-2', 'ready'],
      ['T-4', 'done'],
    ];

    const views = statuses.map(([id, status]) => taskView(id, { status }));

    expect(ids(views.toSorted(taskComparator('status')))).toEqual(['T-2', 'T-3', 'T-1', 'T-4']);
  });
});

describe('nextTaskListSort', () => {
  it('cycles default, id, status, title, default', () => {
    const sorts: TaskListSort[] = ['default', 'id', 'status', 'title'];

    expect(sorts.map(nextTaskListSort)).toEqual(['id', 'status', 'title', 'default']);
  });
});
