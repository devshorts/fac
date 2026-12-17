import { describe, expect, it } from 'vitest';

import type { TaskStatus } from '../tasks/task-state.js';

import { alsoWaitsForLabel, dependencyGraphRows, type DependencyGraphTask } from './dependency-graph.js';

function task(id: string, dependsOn: string[] = [], status: TaskStatus = 'ready'): DependencyGraphTask {
  return { id, dependsOn, status };
}

/** One string per row: the tree lines, the id and the other tasks it waits for. */
function drawing(tasks: readonly DependencyGraphTask[]): string[] {
  return dependencyGraphRows(tasks).map(row => `${row.prefix}${row.taskId}${alsoWaitsForLabel(row.alsoWaitsFor)}`);
}

describe('dependencyGraphRows', () => {
  it('draws nothing for no tasks', () => {
    expect(dependencyGraphRows([])).toEqual([]);
  });

  it('gives each row its tree lines, depth and the tasks it waits for besides its parent', () => {
    expect(dependencyGraphRows([task('A'), task('B'), task('C', ['A', 'B'])])).toEqual([
      { taskId: 'A', prefix: '', depth: 0, alsoWaitsFor: [] },
      { taskId: 'C', prefix: '\u2514\u2500 ', depth: 1, alsoWaitsFor: ['B'] },
      { taskId: 'B', prefix: '', depth: 0, alsoWaitsFor: [] },
    ]);
  });

  it('indents a chain one step per task, the task that finishes first on top', () => {
    expect(drawing([task('C', ['B']), task('B', ['A']), task('A')])).toEqual([
      'A',
      '\u2514\u2500 B',
      '   \u2514\u2500 C',
    ]);
  });

  it('runs a line past the children of a task to its next sibling', () => {
    const tasks = [task('A'), task('B', ['A']), task('C', ['A']), task('D', ['B'])];

    expect(drawing(tasks)).toEqual(['A', '\u251c\u2500 B', '\u2502  \u2514\u2500 D', '\u2514\u2500 C']);
  });

  it('draws a task once, under the first task it waits for, and names the others', () => {
    const tasks = [task('A'), task('B'), task('C'), task('D', ['B', 'A', 'C'])];

    expect(drawing(tasks)).toEqual(['A', 'B', '\u2514\u2500 D (also waits for A, C)', 'C']);
  });

  it('never indents a task that waits for nothing', () => {
    const tasks = [task('A'), task('B', ['X']), task('C'), task('X')];

    expect(drawing(tasks)).toEqual(['A', 'X', '\u2514\u2500 B', 'C']);
  });

  it('puts the trees and the children in the order of the first task in each', () => {
    const tasks = [task('D', ['C']), task('B', ['A']), task('S', ['R']), task('C', ['R']), task('A'), task('R')];

    expect(drawing(tasks)).toEqual([
      'R',
      '\u251c\u2500 C',
      '\u2502  \u2514\u2500 D',
      '\u2514\u2500 S',
      'A',
      '\u2514\u2500 B',
    ]);
  });

  it('shows a done task only when an open task waits on it, and never a cancelled one', () => {
    const tasks = [
      task('A', [], 'done'),
      task('B', [], 'done'),
      task('C', ['B'], 'done'),
      task('D', [], 'cancelled'),
      task('E', ['D', 'A'], 'running'),
    ];

    expect(drawing(tasks)).toEqual(['A', '\u2514\u2500 E']);
  });

  it('draws a done task above the task that waits for it, not under the one it once waited for', () => {
    const tasks = [task('T-001', ['T-003']), task('T-002', ['T-001'], 'done'), task('T-003', ['T-002'])];

    expect(drawing(tasks)).toEqual(['T-002', '\u2514\u2500 T-003', '   \u2514\u2500 T-001']);
  });

  it('skips a dependency with no task', () => {
    expect(drawing([task('A', ['T-404'])])).toEqual(['A']);
  });

  it('draws every task of a cycle once', () => {
    const tasks = [task('A', ['B']), task('B', ['A']), task('C', ['A']), task('D', ['D'])];

    expect(drawing(tasks)).toEqual(['B (also waits for A)', '\u2514\u2500 A', '   \u2514\u2500 C', 'D']);
  });
});
