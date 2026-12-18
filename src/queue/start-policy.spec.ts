import { describe, expect, it } from 'vitest';

import type { TaskState, TaskStatus } from '../tasks/task-state.js';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { occupiesSlot, type SlotTask, tasksToStart } from './start-policy.js';

const STARTED_RUN = EngineFixtures.run({ stage: 'plan', startedAt: '2026-01-01T00:00:00.000Z' });

function queued(id: string, queueRank: string, overrides: Partial<TaskState> = {}): SlotTask {
  return {
    task: EngineFixtures.queuedTask(id, queueRank, overrides),
    driverAlive: false,
    briefUpdating: false,
    waitsForSlot: false,
  };
}

function started(id: string, status: TaskStatus, driverAlive: boolean): SlotTask {
  return {
    task: EngineFixtures.task({ id, status, runs: [STARTED_RUN] }),
    driverAlive,
    briefUpdating: false,
    waitsForSlot: false,
  };
}

function unreadable(driverAlive: boolean): SlotTask {
  return { task: undefined, driverAlive, briefUpdating: false, waitsForSlot: false };
}

describe('occupiesSlot', () => {
  it.each<{ name: string; entry: SlotTask; expected: boolean }>([
    { name: 'running with a live driver', entry: started('T-001', 'running', true), expected: true },
    { name: 'ready with a live driver', entry: started('T-001', 'ready', true), expected: true },
    { name: 'stale running without a driver', entry: started('T-001', 'running', false), expected: false },
    { name: 'awaiting a gate', entry: started('T-001', 'awaiting_gate', false), expected: false },
    { name: 'paused', entry: started('T-001', 'paused', false), expected: false },
    { name: 'blocked', entry: started('T-001', 'blocked', false), expected: false },
    { name: 'failed', entry: started('T-001', 'failed', false), expected: false },
    { name: 'done', entry: started('T-001', 'done', false), expected: false },
    { name: 'unreadable with a live driver', entry: unreadable(true), expected: true },
    {
      name: 'queued with a brief update running',
      entry: { ...queued('T-001', 'a0'), briefUpdating: true },
      expected: false,
    },
    { name: 'unreadable without a driver', entry: unreadable(false), expected: false },
  ])('$name -> $expected', ({ entry, expected }) => {
    expect(occupiesSlot(entry)).toBe(expected);
  });
});

describe('tasksToStart with tasks that wait for dependencies', () => {
  function waiting(id: string, overrides: Partial<TaskState> = {}): SlotTask {
    const task = EngineFixtures.task({ id, status: 'awaiting_tasks', runs: [STARTED_RUN], ...overrides });

    return { task, driverAlive: false, briefUpdating: false, waitsForSlot: false };
  }

  it.each<{ name: string; tasks: SlotTask[]; maxParallel: number; expected: string[] }>([
    {
      name: 'starts them before queued tasks, in id order',
      tasks: [queued('T-001', 'a0'), waiting('T-002'), waiting('T-003')],
      maxParallel: 3,
      expected: ['T-002', 'T-003', 'T-001'],
    },
    {
      name: 'starts only as many as there are free slots',
      tasks: [started('T-001', 'running', true), waiting('T-002'), waiting('T-003'), queued('T-004', 'a0')],
      maxParallel: 2,
      expected: ['T-002'],
    },
    {
      name: 'skips one with an open or cancelled dependency, which holds no slot',
      tasks: [
        started('T-001', 'blocked', false),
        started('T-002', 'cancelled', false),
        waiting('T-003', { dependsOn: ['T-001'] }),
        waiting('T-004', { dependsOn: ['T-002'] }),
        queued('T-005', 'a0'),
      ],
      maxParallel: 1,
      expected: ['T-005'],
    },
    {
      name: 'starts one whose hold dates from its time in the queue',
      tasks: [waiting('T-001', { hold: { source: 'cli' } })],
      maxParallel: 1,
      expected: ['T-001'],
    },
    {
      name: 'does not start one whose driver is still alive',
      tasks: [{ ...waiting('T-001'), driverAlive: true }],
      maxParallel: 2,
      expected: [],
    },
  ])('$name', ({ tasks, maxParallel, expected }) => {
    expect(tasksToStart({ tasks, maxParallel, holdOf: () => undefined, isPublished: () => false })).toEqual(expected);
  });
});

describe('tasksToStart with tasks that wait for a slot', () => {
  function answered(id: string, status: TaskStatus): SlotTask {
    return { ...started(id, status, false), waitsForSlot: true };
  }

  it.each<{ name: string; tasks: SlotTask[]; maxParallel: number; expected: string[] }>([
    {
      name: 'starts an answered task in a free slot',
      tasks: [answered('T-001', 'awaiting_gate')],
      maxParallel: 1,
      expected: ['T-001'],
    },
    {
      name: 'starts no answered task while every slot is taken',
      tasks: [started('T-001', 'running', true), answered('T-002', 'awaiting_gate')],
      maxParallel: 1,
      expected: [],
    },
    {
      name: 'never starts a task whose gate nobody answered',
      tasks: [started('T-001', 'awaiting_gate', false)],
      maxParallel: 3,
      expected: [],
    },
    {
      name: 'starts them before queued tasks, in id order with the ones that waited for other tasks',
      tasks: [
        queued('T-001', 'a0'),
        answered('T-002', 'failed'),
        started('T-003', 'awaiting_tasks', false),
        answered('T-004', 'awaiting_gate'),
      ],
      maxParallel: 4,
      expected: ['T-002', 'T-003', 'T-004', 'T-001'],
    },
    {
      name: 'gives the only free slot to an answered task before a queued one',
      tasks: [queued('T-001', 'a0'), answered('T-002', 'awaiting_gate')],
      maxParallel: 1,
      expected: ['T-002'],
    },
    {
      name: 'skips one whose driver is alive',
      tasks: [{ ...answered('T-001', 'awaiting_gate'), driverAlive: true }],
      maxParallel: 2,
      expected: [],
    },
  ])('$name', ({ tasks, maxParallel, expected }) => {
    expect(tasksToStart({ tasks, maxParallel, holdOf: () => undefined, isPublished: () => false })).toEqual(expected);
  });
});

describe('tasksToStart with tasks that another one holds', () => {
  const HELD_SINCE = '2026-01-01T00:00:00.000Z';

  /** What tasksToStart starts of one waiting task and one queued task when a hold keeps `heldId` out of its stage. */
  function startedWith(overrides: Partial<TaskState>, heldId?: string): string[] {
    const task = EngineFixtures.task({ id: 'T-001', status: 'awaiting_tasks', runs: [STARTED_RUN], ...overrides });

    return tasksToStart({
      tasks: [{ task, driverAlive: false, briefUpdating: false, waitsForSlot: false }, queued('T-002', 'a0')],
      maxParallel: 1,
      holdOf: ({ id }) => (id === heldId ? { taskId: 'T-009', reason: 'conflict' } : undefined),
      isPublished: () => false,
    });
  }

  it('skips a held task and starts it once nothing holds it', () => {
    expect(startedWith({ heldSince: HELD_SINCE }, 'T-001')).toEqual(['T-002']);
    expect(startedWith({ heldSince: HELD_SINCE })).toEqual(['T-001']);
  });

  it('starts a held task without heldSince, so that its driver records the time', () => {
    expect(startedWith({}, 'T-001')).toEqual(['T-001']);
  });

  it('starts a released task with an open dependency, so that its driver decides whether the stage waits for it', () => {
    expect(startedWith({ heldSince: HELD_SINCE, dependsOn: ['T-002'] })).toEqual(['T-001']);
  });
});

describe('tasksToStart', () => {
  it.each<{ name: string; tasks: SlotTask[]; maxParallel: number; expected: string[] }>([
    {
      name: 'starts queued tasks in priority order while slots are free',
      tasks: [queued('T-003', 'a0'), queued('T-001', 'a2'), queued('T-002', 'a1')],
      maxParallel: 2,
      expected: ['T-003', 'T-002'],
    },
    {
      name: 'starts nothing when every slot is full',
      tasks: [started('T-001', 'running', true), started('T-002', 'running', true), queued('T-003', 'a0')],
      maxParallel: 2,
      expected: [],
    },
    {
      name: 'fills only the free slots',
      tasks: [started('T-001', 'running', true), queued('T-002', 'a0'), queued('T-003', 'a1')],
      maxParallel: 2,
      expected: ['T-002'],
    },
    {
      name: 'counts unreadable tasks with a live driver and skips the rest of them',
      tasks: [unreadable(true), unreadable(false), queued('T-003', 'a0'), queued('T-004', 'a1')],
      maxParallel: 2,
      expected: ['T-003'],
    },
    {
      name: 'does not count gate, paused, blocked, failed, done or stale tasks',
      tasks: [
        started('T-001', 'awaiting_gate', false),
        started('T-002', 'paused', false),
        started('T-003', 'blocked', false),
        started('T-004', 'failed', false),
        started('T-005', 'done', false),
        started('T-006', 'running', false),
        queued('T-007', 'a0'),
      ],
      maxParallel: 1,
      expected: ['T-007'],
    },
    {
      name: 'does not restart a queued task whose driver is alive, and counts it',
      tasks: [{ ...queued('T-001', 'a0'), driverAlive: true }, queued('T-002', 'a1')],
      maxParallel: 1,
      expected: [],
    },
    {
      name: 'starts a task whose dependency is done',
      tasks: [started('T-001', 'done', false), queued('T-002', 'a0', { dependsOn: ['T-001'] })],
      maxParallel: 1,
      expected: ['T-002'],
    },
    {
      name: 'skips a task whose dependency is not done',
      tasks: [started('T-001', 'awaiting_gate', false), queued('T-002', 'a0', { dependsOn: ['T-001'] })],
      maxParallel: 1,
      expected: [],
    },
    {
      name: 'skips a held task',
      tasks: [queued('T-001', 'a0', { hold: { source: 'cli' } })],
      maxParallel: 3,
      expected: [],
    },
    {
      name: 'skips a task being updated and starts the next',
      tasks: [{ ...queued('T-001', 'a0'), briefUpdating: true }, queued('T-002', 'a1'), queued('T-003', 'a2')],
      maxParallel: 1,
      expected: ['T-002'],
    },
    {
      name: 'keeps a task waiting for a dependency whose brief is being updated',
      tasks: [{ ...queued('T-001', 'a0'), briefUpdating: true }, queued('T-002', 'a1', { dependsOn: ['T-001'] })],
      maxParallel: 2,
      expected: [],
    },
    {
      name: 'starts a lower task when every higher one is held or waiting',
      tasks: [
        started('T-001', 'running', true),
        queued('T-002', 'a0', { hold: { source: 'skill', reason: 'waits for design' } }),
        queued('T-003', 'a1', { dependsOn: ['T-001'] }),
        queued('T-004', 'a2'),
        queued('T-005', 'a3'),
      ],
      maxParallel: 2,
      expected: ['T-004'],
    },
  ])('$name', ({ tasks, maxParallel, expected }) => {
    expect(tasksToStart({ tasks, maxParallel, holdOf: () => undefined, isPublished: () => false })).toEqual(expected);
  });
});

describe('tasksToStart with a sibling below', () => {
  const PUBLISHED_RUN = EngineFixtures.run({ stage: 'pr', startedAt: '2026-01-01T00:00:00.000Z' });

  function sibling(id: string, overrides: Partial<TaskState> = {}): SlotTask {
    const task = EngineFixtures.task({
      id,
      parent: 'T-001',
      status: 'awaiting_gate',
      runs: [STARTED_RUN],
      ...overrides,
    });

    return { task, driverAlive: false, briefUpdating: false, waitsForSlot: false };
  }

  function published(id: string, overrides: Partial<TaskState> = {}): SlotTask {
    return sibling(id, { runs: [STARTED_RUN, PUBLISHED_RUN], ...overrides });
  }

  function above(dependsOn: string[], overrides: Partial<TaskState> = {}): SlotTask {
    return queued('T-009', 'a0', { parent: 'T-001', dependsOn, ...overrides });
  }

  const isPublished = (task: TaskState): boolean => task.runs.includes(PUBLISHED_RUN);

  it.each<{ name: string; tasks: SlotTask[]; expected: string[] }>([
    { name: 'starts once it is published', tasks: [published('T-002'), above(['T-002'])], expected: ['T-009'] },
    { name: 'waits while it is not published', tasks: [sibling('T-002'), above(['T-002'])], expected: [] },
    {
      name: 'waits for a cancelled one',
      tasks: [published('T-002', { status: 'cancelled' }), above(['T-002'])],
      expected: [],
    },
    {
      name: 'waits while two are open',
      tasks: [published('T-002'), published('T-003'), above(['T-002', 'T-003'])],
      expected: [],
    },
    {
      name: 'starts once all but a published one are done',
      tasks: [published('T-002', { status: 'done' }), published('T-003'), above(['T-002', 'T-003'])],
      expected: ['T-009'],
    },
    {
      name: 'waits for an open task outside the family as well',
      tasks: [published('T-002'), started('T-004', 'awaiting_gate', false), above(['T-002', 'T-004'])],
      expected: [],
    },
    {
      name: 'waits for a published task outside the family',
      tasks: [published('T-002', { parent: undefined }), above(['T-002'])],
      expected: [],
    },
    {
      name: 'keeps a task at a waiting stage until it is done',
      tasks: [published('T-002'), above(['T-002'], { status: 'awaiting_tasks', runs: [STARTED_RUN] })],
      expected: [],
    },
  ])('$name', ({ tasks, expected }) => {
    expect(tasksToStart({ tasks, maxParallel: 3, holdOf: () => undefined, isPublished })).toEqual(expected);
  });
});
