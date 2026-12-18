import { describe, expect, it } from 'vitest';

import type { StageHold } from '../../../queue/stage-holds.js';
import type { TaskState, TaskStatus } from '../../../tasks/task-state.js';

import { EngineFixtures } from '../../../testing/engine-fixtures.js';
import { TaskLinkIndex, type TaskLinks, taskNeedsYou } from './task-links.js';

describe('TaskLinkIndex', () => {
  const HOLD: StageHold = { taskId: 'T-003', reason: 'conflict' };

  function linksOf(task: Partial<TaskState>): TaskLinks {
    const tasks = [
      EngineFixtures.task({ id: 'T-001', status: 'done' }),
      EngineFixtures.task({ id: 'T-002', status: 'cancelled' }),
      EngineFixtures.task({ id: 'T-003', status: 'running', parent: 'T-001' }),
      EngineFixtures.task({ id: 'T-005', status: 'split' }),
    ];

    return new TaskLinkIndex(tasks, () => HOLD).of(EngineFixtures.task(task));
  }

  it('lists the children of a task', () => {
    expect(linksOf({ id: 'T-001' }).children).toEqual(['T-003']);
    expect(linksOf({ id: 'T-003' }).children).toEqual([]);
  });

  it('names what holds a task only while it is awaiting_tasks', () => {
    expect(linksOf({ id: 'T-004', status: 'awaiting_tasks' }).stageHold).toEqual(HOLD);
    expect(linksOf({ id: 'T-004', status: 'running' })).not.toHaveProperty('stageHold');
  });

  it('lists the dependencies that are not done, and which of them are cancelled or split', () => {
    const links = linksOf({ id: 'T-004', dependsOn: ['T-001', 'T-002', 'T-003', 'T-005', 'T-009'] });

    expect(links).toMatchObject({
      waitsFor: ['T-002', 'T-003', 'T-005', 'T-009'],
      ended: { cancelled: ['T-002'], split: ['T-005'] },
    });
  });

  it.each(['done', 'cancelled', 'split'] as const)('lists no dependencies for a %s task', status => {
    const links = linksOf({ id: 'T-004', status, dependsOn: ['T-002', 'T-003'] });

    expect(links).toMatchObject({ waitsFor: [], ended: { cancelled: [], split: [] } });
  });
});

describe('taskNeedsYou', () => {
  it.each<{
    status: TaskStatus;
    stale?: boolean;
    waitsForSlot?: boolean;
    cancelled?: string[];
    split?: string[];
    expected: boolean;
  }>([
    { status: 'ready', expected: false },
    { status: 'running', expected: false },
    { status: 'running', stale: true, expected: true },
    { status: 'awaiting_gate', expected: true },
    { status: 'awaiting_gate', waitsForSlot: true, expected: false },
    { status: 'failed', waitsForSlot: true, expected: false },
    { status: 'awaiting_tasks', expected: false },
    { status: 'awaiting_tasks', cancelled: ['T-002'], expected: true },
    { status: 'awaiting_tasks', split: ['T-005'], expected: true },
    { status: 'running', cancelled: ['T-002'], expected: false },
    { status: 'paused', expected: false },
    { status: 'blocked', expected: true },
    { status: 'failed', expected: true },
    { status: 'done', expected: false },
    { status: 'cancelled', expected: false },
    { status: 'split', expected: false },
  ])(
    '$status, stale $stale, waits for a slot $waitsForSlot, cancelled $cancelled, split $split -> $expected',
    input => {
      const { status, stale = false, waitsForSlot = false, cancelled = [], split = [], expected } = input;

      expect(taskNeedsYou({ status, stale, waitsForSlot, ended: { cancelled, split } })).toBe(expected);
    }
  );
});
