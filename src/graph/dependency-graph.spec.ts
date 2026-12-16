import { describe, expect, it } from 'vitest';

import type { TaskStatus } from '../tasks/task-state.js';

import { dependencyGraphRows, type DependencyGraphTask } from './dependency-graph.js';

function task(id: string, dependsOn: string[] = [], status: TaskStatus = 'ready'): DependencyGraphTask {
  return { id, dependsOn, status };
}

/** One string per row: the lines, then the id of a task row. */
function drawing(tasks: readonly DependencyGraphTask[]): string[] {
  return dependencyGraphRows(tasks).map(row => (row.kind === 'task' ? `${row.lines}  ${row.taskId}` : row.lines));
}

describe('dependencyGraphRows', () => {
  it('draws nothing for no tasks', () => {
    expect(dependencyGraphRows([])).toEqual([]);
  });

  it('marks task rows and link rows', () => {
    expect(dependencyGraphRows([task('A'), task('B'), task('C', ['A', 'B'])])).toEqual([
      { kind: 'task', lines: 'o', taskId: 'A' },
      { kind: 'task', lines: '| o', taskId: 'B' },
      { kind: 'link', lines: '|/' },
      { kind: 'task', lines: 'o', taskId: 'C' },
    ]);
  });

  it('draws a chain in one lane, the task that finishes first on top', () => {
    expect(drawing([task('C', ['B']), task('B', ['A']), task('A')])).toEqual(['o  A', 'o  B', 'o  C']);
  });

  it('branches to each task that waits for the same one', () => {
    expect(drawing([task('A'), task('B', ['A']), task('C', ['A'])])).toEqual(['o  A', '|\\', 'o |  B', '  o  C']);
  });

  it('joins the lines of two dependencies', () => {
    const tasks = [task('T-085', ['T-084', 'T-073']), task('T-084', ['T-083']), task('T-083'), task('T-073')];

    expect(drawing(tasks)).toEqual(['o  T-083', 'o  T-084', '| o  T-073', '|/', 'o  T-085']);
  });

  it('branches and joins again', () => {
    const tasks = [task('A'), task('B', ['A']), task('C', ['A']), task('D', ['B', 'C'])];

    expect(drawing(tasks)).toEqual(['o  A', '|\\', 'o |  B', '| o  C', '|/', 'o  D']);
  });

  it('joins three lines, the rightmost first', () => {
    const tasks = [task('A'), task('B'), task('C'), task('D', ['A', 'B', 'C'])];

    expect(drawing(tasks)).toEqual(['o  A', '| o  B', '| | o  C', '|-|/', '|/', 'o  D']);
  });

  it('branches across an active lane', () => {
    const tasks = [task('A'), task('B', ['A']), task('C', ['A']), task('D', ['A'])];

    expect(drawing(tasks)).toEqual(['o  A', '|\\', '|-|\\', 'o | |  B', '  o |  C', '    o  D']);
  });

  it('keeps a task off a lane that a branch just took, and crosses a free lane with dashes', () => {
    const tasks = [task('A'), task('B'), task('C', ['A', 'B']), task('D', ['A', 'B'])];

    expect(drawing(tasks)).toEqual(['o  A', '|\\', '| | o  B', '| | |\\', '|-|/  |', 'o |   |  C', '  |--/', '  o  D']);
  });

  it('keeps a group to the right of an unrelated task above it', () => {
    const tasks = [
      task('T-001'),
      task('T-083'),
      task('T-084', ['T-083']),
      task('T-073'),
      task('T-085', ['T-084', 'T-073']),
      task('T-090'),
    ];

    expect(drawing(tasks)).toEqual([
      'o  T-001',
      '  o  T-083',
      '  o  T-084',
      '  | o  T-073',
      '  |/',
      '  o  T-085',
      'o  T-090',
    ]);
  });

  it('draws separate chains in separate lanes', () => {
    const tasks = [task('A'), task('C'), task('B', ['A']), task('D', ['C'])];

    expect(drawing(tasks)).toEqual(['o  A', 'o  B', '  o  C', '  o  D']);
  });

  it('steps between lanes 0 and 1 for unrelated tasks', () => {
    expect(drawing([task('A'), task('B'), task('C')])).toEqual(['o  A', '  o  B', 'o  C']);
  });

  it('shows a done task only when an open task waits on it, and never a cancelled one', () => {
    const tasks = [
      task('A', [], 'done'),
      task('B', [], 'done'),
      task('C', ['B'], 'done'),
      task('D', [], 'cancelled'),
      task('E', ['A', 'D'], 'running'),
    ];

    expect(drawing(tasks)).toEqual(['o  A', 'o  E']);
  });

  it('skips a dependency with no task', () => {
    expect(drawing([task('A', ['T-404'])])).toEqual(['o  A']);
  });

  it('draws tasks of an existing cycle once, without the line that would run upward', () => {
    const tasks = [task('A', ['B']), task('B', ['A']), task('C', ['C'])];

    expect(drawing(tasks)).toEqual(['o  B', 'o  A', '  o  C']);
  });

  it('draws a cycle and the task that waits for it', () => {
    expect(drawing([task('A', ['B']), task('B', ['A']), task('C', ['A'])])).toEqual(['o  B', 'o  A', 'o  C']);
  });
});
