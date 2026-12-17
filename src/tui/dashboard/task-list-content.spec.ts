import { describe, expect, it } from 'vitest';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { TaskFold, TaskListEntry } from './task-list-window.js';

import { dependencyGraphRows } from '../../graph/dependency-graph.js';
import { taskView } from '../../testing/fake-factory-app.js';
import { dashboardRows } from '../../views/task-order.js';
import {
  flatListContent,
  graphListContent,
  keptSelection,
  selectedIn,
  type TaskListContent,
} from './task-list-content.js';

function graphOf(
  views: readonly TaskView[],
  { doneParents = [], collapsed = [] }: { doneParents?: readonly string[]; collapsed?: readonly string[] } = {}
): TaskListContent {
  return graphListContent(dashboardRows(views, true), new Set(doneParents), new Set(collapsed));
}

function foldsIn(content: TaskListContent): Record<string, TaskFold | undefined> {
  return Object.fromEntries(
    content.entries.flatMap(entry => (entry.kind === 'task' ? [[entry.row.view.task.id, entry.node?.fold]] : []))
  );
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
    expect(content.graph).toBeUndefined();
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
      { doneParents: ['T-008'] }
    );

    expect(entries.map(entry => (entry.kind === 'task' ? entry.node?.parent : entry.kind))).toEqual([
      'T-008',
      undefined,
      undefined,
    ]);
  });
});

/** T-001 is waited for by T-002, which the blocked T-003 waits for; T-004 waits for nothing. */
const FOLDABLE = [
  taskView('T-001', { status: 'ready', queueRank: 'a0' }),
  taskView('T-002', { status: 'ready', queueRank: 'a1', dependsOn: ['T-001'] }),
  taskView('T-003', { status: 'blocked', dependsOn: ['T-002'] }),
  taskView('T-004', { status: 'ready', queueRank: 'a2' }),
];

describe('graphListContent with folds', () => {
  it('marks the tasks that can hide others', () => {
    expect(foldsIn(graphOf(FOLDABLE))).toEqual({
      'T-001': { kind: 'expanded' },
      'T-002': { kind: 'expanded' },
      'T-003': { kind: 'none' },
      'T-004': { kind: 'none' },
    });
  });

  it('leaves the hidden tasks out of the rows and counts them, with whether one needs a person', () => {
    const content = graphOf(FOLDABLE, { collapsed: ['T-001'] });

    expect(taskIds(content).toSorted()).toEqual(['T-001', 'T-004']);
    expect(foldsIn(content)['T-001']).toEqual({ kind: 'collapsed', hiddenCount: 2, needsYou: true });
  });

  it('does not ask for a person when only the collapsed task itself needs one', () => {
    const content = graphOf(
      [taskView('T-001', { status: 'blocked' }), taskView('T-002', { status: 'ready', dependsOn: ['T-001'] })],
      { collapsed: ['T-001'] }
    );

    expect(foldsIn(content)['T-001']).toEqual({ kind: 'collapsed', hiddenCount: 1, needsYou: false });
  });
});

describe('the selection in a graph with T-001 collapsed', () => {
  const content = graphOf(FOLDABLE, { collapsed: ['T-001'] });
  const first = content.rows[0]?.view.task.id;

  it.each([
    { name: 'the task itself', taskId: 'T-004', shown: 'T-004', kept: 'T-004' },
    {
      name: 'the collapsed row of a hidden task, which stays selected',
      taskId: 'T-003',
      shown: 'T-001',
      kept: 'T-003',
    },
    { name: 'the first row for a task that is gone', taskId: 'T-404', shown: first, kept: first },
    { name: 'the first row for none', taskId: undefined, shown: first, kept: first },
  ])('shows $name', ({ taskId, shown, kept }) => {
    expect(selectedIn(content, taskId)?.task.id).toBe(shown);
    expect(keptSelection(content, taskId)).toBe(kept);
  });

  it('is empty in an empty list', () => {
    expect(selectedIn(flatListContent([]), 'T-001')).toBeUndefined();
    expect(keptSelection(flatListContent([]), 'T-001')).toBeUndefined();
  });
});
