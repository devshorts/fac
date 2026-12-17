import { describe, expect, it } from 'vitest';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { TaskListEntry } from './task-list-window.js';

import { dependencyGraphRows } from '../../graph/dependency-graph.js';
import { taskView } from '../../testing/fake-factory-app.js';
import { dashboardRows } from '../../views/task-order.js';
import { flatListContent, graphListContent, type TaskListContent } from './task-list-content.js';

function graphOf(views: readonly TaskView[], doneParents: readonly string[] = []): TaskListContent {
  return graphListContent(dashboardRows(views, true), new Set(doneParents));
}

function taskIds(content: TaskListContent): string[] {
  return content.rows.map(row => row.view.task.id);
}

function lanesOf(entry: TaskListEntry): string | undefined {
  switch (entry.kind) {
    case 'heading':
      return undefined;
    case 'link':
      return entry.lanes;
    case 'task':
      return entry.node?.lanes;
  }
}

/** T-085 waits for T-084 and T-073, and T-084 waits for T-083. */
const JOINED = [
  taskView('T-083', { status: 'ready', queueRank: 'a0' }),
  taskView('T-084', { status: 'ready', queueRank: 'a1', dependsOn: ['T-083'] }),
  taskView('T-073', { status: 'ready', queueRank: 'a2' }),
  taskView('T-085', { status: 'ready', queueRank: 'a3', dependsOn: ['T-084', 'T-073'] }),
];

describe('flatListContent', () => {
  it('keeps the rows and adds the group headings', () => {
    const rows = dashboardRows(JOINED, false);

    const content = flatListContent(rows);

    expect(content.rows).toEqual(rows);
    expect(content.entries.map(entry => entry.kind)).toEqual(['heading', 'task', 'task', 'task', 'task']);
    expect(content.dependencies).toBeUndefined();
  });
});

describe('graphListContent', () => {
  it('draws the lanes of dependencyGraphRows', () => {
    const lanes = graphOf(JOINED).entries.map(lanesOf);

    expect(lanes).toEqual(['o', 'o', '| o', '|/', 'o']);
    expect(lanes).toEqual(dependencyGraphRows(JOINED.map(view => view.task)).map(row => row.lines));
  });

  it('lists the tasks in the order it draws them, each entry with its index', () => {
    const content = graphOf([
      taskView('T-001', { status: 'ready', queueRank: 'a0', dependsOn: ['T-002'] }),
      taskView('T-002', { status: 'ready', queueRank: 'a1' }),
    ]);

    const drawn = content.entries.flatMap(entry => (entry.kind === 'task' ? [entry] : []));

    expect(taskIds(content)).toEqual(['T-002', 'T-001']);
    expect(drawn.map(entry => entry.row)).toEqual(content.rows);
    expect(drawn.map(entry => entry.index)).toEqual([0, 1]);
  });

  it('maps each drawn task to the tasks it waits for', () => {
    expect(graphOf(JOINED).dependencies?.get('T-085')).toEqual(['T-084', 'T-073']);
  });

  it('shows only the done tasks an open task waits for, and no cancelled task', () => {
    const content = graphOf([
      taskView('T-001', { status: 'done' }),
      taskView('T-002', { status: 'done' }),
      taskView('T-003', { status: 'cancelled' }),
      taskView('T-004', { status: 'ready', dependsOn: ['T-001', 'T-003'] }),
    ]);

    expect(taskIds(content)).toEqual(['T-001', 'T-004']);
  });

  it('names the parent of a task only once that parent is done', () => {
    const { entries } = graphOf(
      [
        taskView('T-001', { status: 'ready', parent: 'T-008' }),
        taskView('T-002', { status: 'ready', parent: 'T-009' }),
        taskView('T-003', { status: 'ready' }),
      ],
      ['T-008']
    );

    expect(entries.map(entry => (entry.kind === 'task' ? entry.node?.parent : entry.kind))).toEqual([
      'T-008',
      undefined,
      undefined,
    ]);
  });
});
