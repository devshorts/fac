import { describe, expect, it } from 'vitest';

import type { TaskState } from './task-state.js';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { baseBranchOf, type BelowRule, siblingBelow, stackChain, type StackStep, stackStep } from './task-stack.js';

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

describe('stackChain', () => {
  const bottom = task({ id: 'T-002', parent: 'T-001' });
  const middle = task({ id: 'T-003', parent: 'T-001', dependsOn: ['T-002'], stack: stackOn('T-002') });
  const top = task({ id: 'T-004', parent: 'T-001', dependsOn: ['T-003'], stack: stackOn('T-003') });

  function stackOn(taskId: string) {
    return { taskId, branch: `factory/${taskId}`, landed: false };
  }

  function chainIds(self: TaskState, tasks: TaskState[]): string[] {
    return stackChain(self, tasks).map(({ id }) => id);
  }

  it.each([
    { name: 'the bottom', self: bottom },
    { name: 'the middle', self: middle },
    { name: 'the top', self: top },
  ])('lists the stack bottom to top from $name', ({ self }) => {
    expect(chainIds(self, [top, bottom, middle])).toEqual(['T-002', 'T-003', 'T-004']);
  });

  it('is the task alone without a stack', () => {
    expect(chainIds(bottom, [bottom, task({ id: 'T-009' })])).toEqual(['T-002']);
  });

  it('keeps the done task below one that has left its branch', () => {
    const { stack: _left, ...left } = middle;

    expect(chainIds(top, [{ ...bottom, status: 'done' }, left, top])).toEqual(['T-002', 'T-003', 'T-004']);
    expect(chainIds(top, [bottom, left, top])).toEqual(['T-003', 'T-004']);
  });

  it('stops below a fork, and follows one path from a task above it', () => {
    const other = { ...top, id: 'T-005' };
    const tasks = [bottom, middle, top, other];

    expect(chainIds(middle, tasks)).toEqual(['T-002', 'T-003']);
    expect(chainIds(other, tasks)).toEqual(['T-002', 'T-003', 'T-005']);
  });

  it('ends at a cancelled task', () => {
    const cancelled: TaskState = { ...middle, status: 'cancelled' };

    expect(chainIds(bottom, [bottom, cancelled, top])).toEqual(['T-002']);
    expect(chainIds(top, [bottom, cancelled, top])).toEqual(['T-004']);
  });

  it('leaves out a task above that has landed', () => {
    const landed = { ...middle, stack: { ...stackOn('T-002'), landed: true } };

    expect(chainIds(bottom, [bottom, landed])).toEqual(['T-002']);
  });
});

describe('siblingBelow', () => {
  const unfinished: BelowRule = { among: sibling => sibling.status !== 'done', accepts: () => true };
  const self = task({ id: 'T-004', parent: 'T-001', dependsOn: ['T-002', 'T-003', 'T-009'] });
  const first = task({ id: 'T-002', parent: 'T-001' });
  const second = task({ id: 'T-003', parent: 'T-001' });
  const stranger = task({ id: 'T-009' });

  it('is the one sibling that is not done', () => {
    expect(siblingBelow(self, [{ ...first, status: 'done' }, second, stranger, self], unfinished)?.id).toBe('T-003');
  });

  it('is undefined while two siblings are not done, and once all are', () => {
    expect(siblingBelow(self, [first, second, stranger, self], unfinished)).toBeUndefined();

    const done = [first, second].map(sibling => ({ ...sibling, status: 'done' as const }));
    expect(siblingBelow(self, [...done, stranger, self], unfinished)).toBeUndefined();
  });

  it('is undefined for a dependency outside the family', () => {
    const { parent: _parent, ...orphan } = self;

    expect(siblingBelow({ ...self, dependsOn: ['T-009'] }, [stranger, self], unfinished)).toBeUndefined();
    expect(siblingBelow({ ...orphan, dependsOn: ['T-009'] }, [stranger, orphan], unfinished)).toBeUndefined();
  });
});
