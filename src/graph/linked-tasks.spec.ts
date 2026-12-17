import { describe, expect, it } from 'vitest';

import type { DependencyGraphTask } from './dependency-graph.js';

import { drawnDependencies, linkedTasks } from './linked-tasks.js';

function task(id: string, dependsOn: string[] = []): DependencyGraphTask {
  return { id, dependsOn, status: 'ready' };
}

describe('drawnDependencies', () => {
  it('maps each drawn task to the drawn tasks it waits for', () => {
    const tasks = [task('A'), task('B'), task('C', ['A', 'B', 'GONE']), task('D', ['C'])];

    expect(drawnDependencies(tasks, new Set(['A', 'C']))).toEqual(
      new Map([
        ['A', []],
        ['C', ['A']],
      ])
    );
  });
});

describe('linkedTasks', () => {
  const tasks = [task('A'), task('B', ['A']), task('C', ['B']), task('D', ['C']), task('E', ['B'])];
  const dependencies = drawnDependencies(tasks, new Set(tasks.map(({ id }) => id)));

  it.each([
    { taskId: 'B', linked: ['A', 'C', 'E'] },
    { taskId: 'A', linked: ['B'] },
    { taskId: 'D', linked: ['C'] },
    { taskId: 'OTHER', linked: [] },
  ])('links $taskId to the tasks one line away only', ({ taskId, linked }) => {
    expect([...linkedTasks(dependencies, taskId)].toSorted()).toEqual(linked);
  });
});
