import { describe, expect, it } from 'vitest';

import type { TaskStatus } from '../tasks/task-state.js';
import type { DependencyGraphTask } from './dependency-graph.js';

import { type CollapsibleGraph, collapsibleGraph } from './collapsible-graph.js';

function task(id: string, dependsOn: string[] = [], status: TaskStatus = 'ready'): DependencyGraphTask {
  return { id, dependsOn, status };
}

/** One string per row: the tree lines, then the id. */
function drawing({ rows }: CollapsibleGraph): string[] {
  return rows.map(row => `${row.prefix}${row.taskId}`);
}

const CHAIN = [task('A'), task('B', ['A']), task('C', ['B'])];
const DIAMOND = [task('A'), task('B', ['A']), task('C', ['A']), task('D', ['B', 'C'])];

describe('collapsibleGraph', () => {
  it('draws every task and says what each can hide while nothing is collapsed', () => {
    const graph = collapsibleGraph(DIAMOND, new Set());

    expect(drawing(graph)).toEqual(['A', '\u251c\u2500 B', '\u2502  \u2514\u2500 D', '\u2514\u2500 C']);

    expect(graph.folds).toEqual(
      new Map([
        ['A', ['B', 'D', 'C']],
        ['B', ['D']],
      ])
    );

    expect(graph.hiddenUnder).toEqual(new Map());
  });

  it.each([
    {
      shape: 'a chain',
      tasks: CHAIN,
      collapsed: ['A'],
      rows: ['A'],
      hiddenUnder: { B: 'A', C: 'A' },
    },
    {
      shape: 'the end of a chain',
      tasks: CHAIN,
      collapsed: ['B'],
      rows: ['A', '\u2514\u2500 B'],
      hiddenUnder: { C: 'B' },
    },
    {
      shape: 'a diamond',
      tasks: DIAMOND,
      collapsed: ['A'],
      rows: ['A'],
      hiddenUnder: { B: 'A', C: 'A', D: 'A' },
    },
    {
      shape: 'a task that also waits for a visible one, with the tasks under it',
      tasks: [task('A'), task('B', ['A']), task('X'), task('D', ['B', 'X']), task('E', ['D'])],
      collapsed: ['A'],
      rows: ['A', 'X'],
      hiddenUnder: { B: 'A', D: 'A', E: 'A' },
    },
    {
      shape: 'nothing under a task that is only the second parent',
      tasks: [task('A'), task('X', [], 'done'), task('D', ['A', 'X'])],
      collapsed: ['X'],
      rows: ['A', '\u2514\u2500 D', 'X'],
      hiddenUnder: {},
    },
    {
      shape: 'a collapsed task inside another, under the outer one',
      tasks: CHAIN,
      collapsed: ['B', 'A'],
      rows: ['A'],
      hiddenUnder: { B: 'A', C: 'A' },
    },
  ])('hides the subtree of the collapsed task: $shape', ({ tasks, collapsed, rows, hiddenUnder }) => {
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

    expect(drawing(graph)).toEqual(['A']);
    expect(Object.fromEntries(graph.hiddenUnder)).toEqual({ B: 'A', C: 'A' });
  });

  it('keeps the root of a cycle', () => {
    const tasks = [task('A', ['B']), task('B', ['A']), task('C', ['A'])];

    const graph = collapsibleGraph(tasks, new Set(['A', 'B']));

    expect(drawing(graph)).toEqual(['B']);
    expect(Object.fromEntries(graph.hiddenUnder)).toEqual({ A: 'B', C: 'B' });
  });

  it('ignores collapsed ids that are gone or hide nothing', () => {
    const graph = collapsibleGraph(CHAIN, new Set(['GONE', 'C']));

    expect(drawing(graph)).toEqual(['A', '\u2514\u2500 B', '   \u2514\u2500 C']);
    expect(graph.hiddenUnder).toEqual(new Map());
  });
});
