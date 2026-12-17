import { describe, expect, it } from 'vitest';

import type { TaskState } from './task-state.js';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { baseBranchOf, type StackStep, stackStep } from './task-stack.js';

const { task } = EngineFixtures;

const below = task({ id: 'T-002', parent: 'T-001', branch: 'factory/T-002-api', status: 'running' });
const stack = { taskId: below.id, branch: below.branch, landed: false };
const above = task({ id: 'T-003', parent: 'T-001', dependsOn: ['T-002'] });
const stacked = { ...above, stack };

interface StackStepRow {
  name: string;
  task: TaskState;
  tasks: TaskState[];
  published: boolean;
  expected: StackStep['kind'];
}

describe('stackStep', () => {
  it.each<StackStepRow>([
    {
      name: 'a stack that has landed',
      task: { ...above, stack: { ...stack, landed: true } },
      tasks: [below],
      published: true,
      expected: 'leave',
    },
    {
      name: 'a dropped dependency',
      task: { ...stacked, dependsOn: [] },
      tasks: [below],
      published: true,
      expected: 'leave',
    },
    {
      name: 'a done task below',
      task: stacked,
      tasks: [{ ...below, status: 'done' }],
      published: true,
      expected: 'leave',
    },
    {
      name: 'a cancelled task below',
      task: stacked,
      tasks: [{ ...below, status: 'cancelled' }],
      published: true,
      expected: 'stay',
    },
    { name: 'an unknown task below', task: stacked, tasks: [], published: true, expected: 'stay' },
    { name: 'an open task below', task: stacked, tasks: [below], published: true, expected: 'follow' },
    { name: 'no stack and a published sibling', task: above, tasks: [below], published: true, expected: 'follow' },
    { name: 'no stack and an unpublished sibling', task: above, tasks: [below], published: false, expected: 'none' },
    {
      name: 'no stack and a cancelled sibling',
      task: above,
      tasks: [{ ...below, status: 'cancelled' }],
      published: true,
      expected: 'none',
    },
    {
      name: 'no stack and a done sibling',
      task: above,
      tasks: [{ ...below, status: 'done' }],
      published: true,
      expected: 'none',
    },
  ])('$name -> $expected', ({ task: self, tasks, published, expected }) => {
    expect(stackStep({ task: self, tasks: [...tasks, self], isPublished: () => published }).kind).toBe(expected);
  });

  it('names the task below and its branch', () => {
    const step = stackStep({ task: above, tasks: [below, above], isPublished: () => true });

    expect(step).toMatchObject({ kind: 'follow', below: { id: 'T-002', branch: 'factory/T-002-api' } });
  });
});

describe('baseBranchOf', () => {
  it.each([
    { name: 'no stack', self: above, expected: 'main' },
    { name: 'a stack', self: stacked, expected: 'factory/T-002-api' },
    { name: 'a landed stack', self: { ...above, stack: { ...stack, landed: true } }, expected: 'main' },
  ])('$name -> $expected', ({ self, expected }) => {
    expect(baseBranchOf(self, { baseBranch: 'main' })).toBe(expected);
  });
});
