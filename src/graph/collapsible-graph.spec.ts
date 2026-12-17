import { describe, expect, it } from 'vitest';

import type { TaskStatus } from '../tasks/task-state.js';
import type { DependencyGraphTask } from './dependency-graph.js';

import { type CollapsibleGraph, collapsibleGraph } from './collapsible-graph.js';

function task(id: string, dependsOn: string[] = [], status: TaskStatus = 'ready'): DependencyGraphTask {
  return { id, dependsOn, status };
}

/** One string per row: the lines, then the id of a task row. */
function drawing({ rows }: CollapsibleGraph): string[] {
  return rows.map(row => (row.kind === 'task' ? `${row.lines}  ${row.taskId}` : row.lines));
}

const CHAIN = [task('A'), task('B', ['A']), task('C', ['B'])];
const DIAMOND = [task('A'), task('B', ['A']), task('C', ['A']), task('D', ['B', 'C'])];

describe('collapsibleGraph', () => {
  it('draws every task and says what each can hide while nothing is collapsed', () => {
    const graph = collapsibleGraph(DIAMOND, new Set());

    expect(drawing(graph)).toEqual(['o  A', '|\\', 'o |  B', '| o  C', '|/', 'o  D']);
    expect(graph.folds).toEqual(new Map([['A', ['B', 'C', 'D']]]));
    expect(graph.hiddenUnder).toEqual(new Map());
  });

  it.each([
    {
      shape: 'a chain',
      tasks: CHAIN,
      collapsed: ['A'],
      rows: ['o  A'],
      hiddenUnder: { B: 'A', C: 'A' },
    },
    {
      shape: 'the end of a chain',
      tasks: CHAIN,
      collapsed: ['B'],
      rows: ['o  A', 'o  B'],
      hiddenUnder: { C: 'B' },
    },
    {
      shape: 'a diamond',
      tasks: DIAMOND,
      collapsed: ['A'],
      rows: ['o  A'],
      hiddenUnder: { B: 'A', C: 'A', D: 'A' },
    },
    {
      shape: 'a task that also waits for a visible one, whose line then starts at the collapsed task',
      tasks: [task('A'), task('B', ['A']), task('X'), task('D', ['B', 'X']), task('E', ['D'])],
      collapsed: ['A'],
      rows: ['o  A', '| o  X', '|/', 'o  D', 'o  E'],
      hiddenUnder: { B: 'A' },
    },
    {
      shape: 'a task that also waits for a done one',
      tasks: [task('A'), task('X', [], 'done'), task('D', ['A', 'X'])],
      collapsed: ['A'],
      rows: ['o  A', '| o  X', '|/', 'o  D'],
      hiddenUnder: {},
    },
    {
      shape: 'a collapsed task inside another, under the outer one',
      tasks: CHAIN,
      collapsed: ['B', 'A'],
      rows: ['o  A'],
      hiddenUnder: { B: 'A', C: 'A' },
    },
  ])('hides only tasks that wait solely on the collapsed task: $shape', ({ tasks, collapsed, rows, hiddenUnder }) => {
    const graph = collapsibleGraph(tasks, new Set(collapsed));

    expect(drawing(graph)).toEqual(rows);
    expect(Object.fromEntries(graph.hiddenUnder)).toEqual(hiddenUnder);
  });

  it('keeps the folds of every task, hidden or not, whatever is collapsed', () => {
    const folds = new Map([
      ['A', ['B', 'C']],
      ['B', ['C']],
    ]);

    expect(collapsibleGraph(CHAIN, new Set()).folds).toEqual(folds);
    expect(collapsibleGraph(CHAIN, new Set(['A'])).folds).toEqual(folds);
  });

  it('keeps a collapsed done root and does not draw its done dependencies', () => {
    const tasks = [task('Z', [], 'done'), task('A', ['Z'], 'done'), task('B', ['A']), task('C', ['B'])];

    const graph = collapsibleGraph(tasks, new Set(['A']));

    expect(drawing(graph)).toEqual(['o  A']);
    expect(Object.fromEntries(graph.hiddenUnder)).toEqual({ B: 'A', C: 'A' });
  });

  it('never hides every task of a cycle', () => {
    const tasks = [task('A', ['B']), task('B', ['A']), task('C', ['A'])];

    const graph = collapsibleGraph(tasks, new Set(['A', 'B']));

    expect(drawing(graph)).toEqual(['o  B']);
    expect(Object.fromEntries(graph.hiddenUnder)).toEqual({ A: 'B', C: 'B' });
  });

  it('keeps a cycle that does not go through the collapsed task', () => {
    const tasks = [task('R'), task('A', ['B', 'R']), task('B', ['A'])];

    expect(collapsibleGraph(tasks, new Set(['R'])).hiddenUnder).toEqual(new Map());
  });

  it('ignores collapsed ids that are gone or hide nothing', () => {
    const graph = collapsibleGraph(CHAIN, new Set(['GONE', 'C']));

    expect(drawing(graph)).toEqual(['o  A', 'o  B', 'o  C']);
    expect(graph.hiddenUnder).toEqual(new Map());
  });
});
