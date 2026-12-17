import { describe, expect, it } from 'vitest';

import type { OpenConflict, TaskState } from '../tasks/task-state.js';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { type StageHold, StageHolds, stageHoldSubject } from './stage-holds.js';

const NOW_MS = Date.parse('2026-01-01T12:00:00.000Z');

const kitchen = EngineFixtures.workflow({
  stages: [
    { name: 'cook', description: 'Cook', run: 'true' },
    { name: 'serve', description: 'Serve', run: 'true', onFail: 'cook', waitForConflicts: { maxMinutes: 30 } },
    { name: 'wash', description: 'Wash', run: 'true' },
  ],
});

function minutesAgo(minutes: number): string {
  return new Date(NOW_MS - minutes * 60_000).toISOString();
}

function conflictSince(minutes: number): OpenConflict {
  return { stage: 'serve', since: minutesAgo(minutes) };
}

/** A task that waits at the stage which waits for conflicts. */
function waiting(id: string, overrides: Partial<TaskState> = {}): TaskState {
  return EngineFixtures.task({ id, stage: 'serve', status: 'awaiting_tasks', ...overrides });
}

/** A task that cooks again to fix a conflict. */
function fixing(id: string, overrides: Partial<TaskState> = {}): TaskState {
  return EngineFixtures.task({ id, stage: 'cook', status: 'running', openConflict: conflictSince(10), ...overrides });
}

function serving(id: string, overrides: Partial<TaskState> = {}): TaskState {
  return EngineFixtures.task({ id, stage: 'serve', status: 'running', updatedAt: minutesAgo(1), ...overrides });
}

function holdsAmong(tasks: readonly TaskState[], deadDrivers: readonly string[] = []): StageHolds {
  return new StageHolds({
    tasks,
    workflowOf: () => kitchen,
    isDriverAlive: id => !deadDrivers.includes(id),
    now: new Date(NOW_MS),
  });
}

/** Each task that is held, with what holds it. */
function heldAmong(tasks: readonly TaskState[], deadDrivers?: readonly string[]): Record<string, StageHold> {
  const holds = holdsAmong(tasks, deadDrivers);

  return Object.fromEntries(
    tasks.flatMap(task => {
      const hold = holds.holdOf(task);

      return hold === undefined ? [] : [[task.id, hold]];
    })
  );
}

describe('StageHolds', () => {
  it('the first conflict holds the second', () => {
    const later = waiting('T-001', { openConflict: conflictSince(5) });
    const earlier = waiting('T-002', { openConflict: conflictSince(10) });

    expect(heldAmong([later, earlier])).toEqual({ 'T-001': { taskId: 'T-002', reason: 'conflict' } });
  });

  it('orders conflicts of the same time by id', () => {
    const tasks = ['T-001', 'T-002'].map(id => waiting(id, { openConflict: conflictSince(5) }));

    expect(heldAmong(tasks)).toEqual({ 'T-002': { taskId: 'T-001', reason: 'conflict' } });
  });

  const heldByConflict = { 'T-002': { taskId: 'T-001', reason: 'conflict' } };
  const heldByTurn = { 'T-002': { taskId: 'T-001', reason: 'turn' } };

  it.each<{ name: string; tasks: TaskState[]; dead?: string[]; expected: Record<string, unknown> }>([
    { name: 'a task alone', tasks: [waiting('T-002')], expected: {} },
    { name: 'a conflict being fixed', tasks: [fixing('T-001'), waiting('T-002')], expected: heldByConflict },
    {
      name: 'a conflict between two drivers',
      tasks: [fixing('T-001', { status: 'ready' }), waiting('T-002')],
      dead: ['T-001'],
      expected: heldByConflict,
    },
    {
      name: 'a conflicted task at a gate',
      tasks: [fixing('T-001', { status: 'awaiting_gate' }), waiting('T-002')],
      expected: heldByConflict,
    },
    ...(['brainstorming', 'blocked', 'failed', 'paused', 'cancelled', 'done'] as const).map(status => ({
      name: `a conflicted task that is ${status}`,
      tasks: [fixing('T-001', { status }), waiting('T-002')],
      expected: {},
    })),
    {
      name: 'a conflicted task that waits for the waiting one',
      tasks: [fixing('T-001', { dependsOn: ['T-002'] }), waiting('T-002')],
      expected: {},
    },
    { name: 'a task at the stage', tasks: [serving('T-001'), waiting('T-002')], expected: heldByTurn },
    {
      name: 'a task at the stage whose driver died',
      tasks: [serving('T-001'), waiting('T-002')],
      dead: ['T-001'],
      expected: {},
    },
    {
      name: 'a task at the stage for longer than the limit',
      tasks: [serving('T-001', { updatedAt: minutesAgo(30) }), waiting('T-002')],
      expected: {},
    },
    {
      name: 'a task that runs another stage',
      tasks: [serving('T-001', { stage: 'cook' }), waiting('T-002')],
      expected: {},
    },
    { name: 'a lower id that waits too', tasks: [waiting('T-001'), waiting('T-002')], expected: heldByTurn },
    {
      name: 'a lower id that waits for a dependency',
      tasks: [waiting('T-001', { dependsOn: ['T-009'] }), waiting('T-002')],
      expected: {},
    },
    {
      name: 'a lower id behind a conflict that the other no longer waits for',
      tasks: [waiting('T-001'), waiting('T-002', { heldSince: minutesAgo(30) }), fixing('T-003')],
      expected: { 'T-001': { taskId: 'T-003', reason: 'conflict' } },
    },
    {
      name: 'two tasks past the limit',
      tasks: [
        waiting('T-001', { heldSince: minutesAgo(40) }),
        waiting('T-002', { heldSince: minutesAgo(35) }),
        fixing('T-003'),
      ],
      expected: heldByTurn,
    },
    {
      name: 'a higher id whose conflict fix is ready to land',
      tasks: [waiting('T-001'), waiting('T-002', { openConflict: conflictSince(5) })],
      expected: { 'T-001': { taskId: 'T-002', reason: 'conflict' } },
    },
    {
      name: 'a task at a stage that does not wait',
      tasks: [fixing('T-001'), waiting('T-002', { stage: 'wash' })],
      expected: {},
    },
  ])('with $name holds $expected', ({ tasks, dead, expected }) => {
    expect(heldAmong(tasks, dead)).toEqual(expected);
  });

  it('names the conflict that a task past the limit no longer waits for', () => {
    const overdue = waiting('T-001', { heldSince: minutesAgo(30) });
    const recent = waiting('T-002', { heldSince: minutesAgo(29) });
    const holds = holdsAmong([overdue, recent, fixing('T-003')]);

    expect(holds.overdueConflictOf(overdue)).toBe('T-003');
    expect(holds.overdueConflictOf(recent)).toBeUndefined();
    expect(holdsAmong([overdue]).overdueConflictOf(overdue)).toBeUndefined();
  });
});

describe('stageHoldSubject', () => {
  it('says what the task waits for', () => {
    expect(stageHoldSubject({ taskId: 'T-126', reason: 'conflict' }, 'serve')).toBe('T-126 to merge its conflict fix');

    expect(stageHoldSubject({ taskId: 'T-127', reason: 'turn' }, 'serve')).toBe('T-127 to finish "serve"');
  });
});
