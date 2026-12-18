import { describe, expect, it } from 'vitest';

import type { DependencyGraphTask } from './dependency-graph.js';

import { drawnDependencies, linkedTasks } from './linked-tasks.js';

function task(id: string, dependsOn: string[] = []): DependencyGraphTask {
  return { id, dependsOn, status: 'ready' };
}

describe('drawnDependencies', () => {
  it('maps each drawn task to the drawn tasks it waits for', () => {
    const tasks = [task('A'), task('B'), task('C', ['A', 'B', 'GONE']), task('D', ['C'])];

    expect(drawnDependencies(tasks, new Set(['A', 'C']), new Map())).toEqual(
      new Map([
        ['A', []],
        ['C', ['A']],
      ])
    );
  });

  it('keeps the real id of a hidden dependency', () => {
    const tasks = [task('A'), task('B', ['A']), task('C', ['B', 'GONE'])];

    expect(drawnDependencies(tasks, new Set(['A', 'C']), new Map([['B', 'A']])).get('C')).toEqual(['B']);
  });
});

describe('linkedTasks', () => {
  const tasks = [task('A'), task('B', ['A']), task('C', ['B']), task('D', ['C']), task('E', ['B'])];
  const dependencies = drawnDependencies(tasks, new Set(tasks.map(({ id }) => id)), new Map());

  it.each([
    { taskId: 'B', linked: ['A', 'C', 'E'] },
    { taskId: 'A', linked: ['B'] },
    { taskId: 'D', linked: ['C'] },
    { taskId: 'OTHER', linked: [] },
  ])('links $taskId to the tasks one line away only', ({ taskId, linked }) => {
    expect([...linkedTasks(dependencies, taskId, new Map())].toSorted()).toEqual(linked);
  });

  describe('with B hidden under A, and D waiting for B and X', () => {
    const folded = [task('A'), task('B', ['A']), task('X'), task('D', ['B', 'X'])];

    it.each([
      { taskId: 'A', linked: [] },
      { taskId: 'D', linked: ['A', 'X'] },
      { taskId: 'X', linked: ['D'] },
    ])('links $taskId to $linked', ({ taskId, linked }) => {
      const hiddenUnder = new Map([['B', 'A']]);

      const links = drawnDependencies(folded, new Set(['A', 'X', 'D']), hiddenUnder);

      expect([...linkedTasks(links, taskId, hiddenUnder)].toSorted()).toEqual(linked);
    });
  });

  describe('with T-002 done, depending on open T-001, and open T-003 waiting for T-002', () => {
    const withDone: DependencyGraphTask[] = [
      task('T-001'),
      { ...task('T-002', ['T-001']), status: 'done' },
      task('T-003', ['T-002']),
    ];

    it.each([
      { taskId: 'T-001', linked: [] },
      { taskId: 'T-002', linked: ['T-003'] },
      { taskId: 'T-003', linked: ['T-002'] },
    ])('links $taskId to $linked', ({ taskId, linked }) => {
      const links = drawnDependencies(withDone, new Set(['T-001', 'T-002', 'T-003']), new Map());

      expect([...linkedTasks(links, taskId, new Map())]).toEqual(linked);
    });
  });

  it('never links a collapsed task to itself', () => {
    const cycle = [task('A', ['B']), task('B', ['A'])];
    const hiddenUnder = new Map([['A', 'B']]);

    const links = drawnDependencies(cycle, new Set(['B']), hiddenUnder);

    expect(linkedTasks(links, 'B', hiddenUnder)).toEqual(new Set());
  });
});
