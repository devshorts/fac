import { generateKeyBetween } from 'fractional-indexing';
import { describe, expect, it } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';

import { FactoryError } from '../engine/errors.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import {
  bottomRank,
  checkDependency,
  dependencyLinks,
  orderQueue,
  planMove,
  queueEntries,
  type QueueMove,
  queueStatus,
  ranksAt,
  repairRanks,
  requireOpen,
  tasksById,
  waitsFor,
  withRanks,
} from './task-queue.js';

const queued = EngineFixtures.queuedTask;

/** Five queued tasks T-001..T-005 ranked a0..a4. */
function fiveQueued(): TaskState[] {
  return ['a0', 'a1', 'a2', 'a3', 'a4'].map((rank, index) => queued(`T-00${index + 1}`, rank));
}

function ids(tasks: readonly TaskState[]): string[] {
  return tasks.map(task => task.id);
}

function moved(tasks: readonly TaskState[], taskId: string, move: QueueMove): string[] {
  const ordered = orderQueue(tasks);

  return ids(orderQueue(withRanks(ordered, planMove(ordered, taskId, move))));
}

describe('orderQueue', () => {
  it('keeps only queued tasks, ordered by rank', () => {
    const tasks = [
      queued('T-001', 'a2'),
      queued('T-002', 'a0'),
      EngineFixtures.task({ id: 'T-003', status: 'running' }),
      queued('T-004', 'a1', { runs: [EngineFixtures.run({ stage: 'plan', startedAt: '2026-01-01T00:00:00.000Z' })] }),
      queued('T-005', 'a1'),
    ];

    expect(ids(orderQueue(tasks))).toEqual(['T-002', 'T-005', 'T-001']);
  });

  it('compares ranks by code point, so a key below a0 sorts first', () => {
    const below = generateKeyBetween(null, 'a0');

    expect(ids(orderQueue([queued('T-001', 'a0'), queued('T-002', below)]))).toEqual(['T-002', 'T-001']);
  });

  it('puts unranked tasks after ranked ones by id, and breaks rank ties by id', () => {
    const tasks = [queued('T-004'), queued('T-003', 'a0'), queued('T-001'), queued('T-002', 'a0')];

    expect(ids(orderQueue(tasks))).toEqual(['T-002', 'T-003', 'T-001', 'T-004']);
  });
});

describe('repairRanks', () => {
  it('returns nothing for a cleanly ranked queue', () => {
    expect(repairRanks(orderQueue(fiveQueued()))).toEqual([]);
  });

  it('ranks unranked and tied tasks so ranks strictly increase along the order', () => {
    const ordered = orderQueue([queued('T-003'), queued('T-001', 'a0'), queued('T-002', 'a0'), queued('T-004', 'a1')]);

    const changes = repairRanks(ordered);
    const repaired = withRanks(ordered, changes);

    expect(changes.map(change => change.taskId)).toEqual(['T-002', 'T-003']);
    expect(ids(orderQueue(repaired))).toEqual(ids(ordered));
    const ranks = repaired.map(task => task.queueRank ?? '');
    expect(ranks.every((rank, index) => index === 0 || (ranks[index - 1] ?? '') < rank)).toBe(true);
  });
});

describe('planMove', () => {
  it.each<{ name: string; taskId: string; move: QueueMove; expected: string[] }>([
    { name: 'up', taskId: 'T-003', move: { kind: 'up' }, expected: ['T-001', 'T-003', 'T-002', 'T-004', 'T-005'] },
    { name: 'down', taskId: 'T-003', move: { kind: 'down' }, expected: ['T-001', 'T-002', 'T-004', 'T-003', 'T-005'] },
    { name: 'top', taskId: 'T-004', move: { kind: 'top' }, expected: ['T-004', 'T-001', 'T-002', 'T-003', 'T-005'] },
    {
      name: 'bottom',
      taskId: 'T-002',
      move: { kind: 'bottom' },
      expected: ['T-001', 'T-003', 'T-004', 'T-005', 'T-002'],
    },
    {
      name: 'before',
      taskId: 'T-005',
      move: { kind: 'before', targetId: 'T-002' },
      expected: ['T-001', 'T-005', 'T-002', 'T-003', 'T-004'],
    },
    {
      name: 'after',
      taskId: 'T-001',
      move: { kind: 'after', targetId: 'T-003' },
      expected: ['T-002', 'T-003', 'T-001', 'T-004', 'T-005'],
    },
    {
      name: 'up from the second place',
      taskId: 'T-002',
      move: { kind: 'up' },
      expected: ['T-002', 'T-001', 'T-003', 'T-004', 'T-005'],
    },
    {
      name: 'down to the last place',
      taskId: 'T-004',
      move: { kind: 'down' },
      expected: ['T-001', 'T-002', 'T-003', 'T-005', 'T-004'],
    },
    {
      name: 'before the first task',
      taskId: 'T-003',
      move: { kind: 'before', targetId: 'T-001' },
      expected: ['T-003', 'T-001', 'T-002', 'T-004', 'T-005'],
    },
    {
      name: 'after the last task',
      taskId: 'T-003',
      move: { kind: 'after', targetId: 'T-005' },
      expected: ['T-001', 'T-002', 'T-004', 'T-005', 'T-003'],
    },
  ])('moves $name', ({ taskId, move, expected }) => {
    expect(moved(fiveQueued(), taskId, move)).toEqual(expected);
  });

  it.each<{ name: string; taskId: string; move: QueueMove }>([
    { name: 'up at the head', taskId: 'T-001', move: { kind: 'up' } },
    { name: 'top at the head', taskId: 'T-001', move: { kind: 'top' } },
    { name: 'down at the tail', taskId: 'T-005', move: { kind: 'down' } },
    { name: 'bottom at the tail', taskId: 'T-005', move: { kind: 'bottom' } },
    { name: 'before the next task', taskId: 'T-002', move: { kind: 'before', targetId: 'T-003' } },
    { name: 'after the previous task', taskId: 'T-003', move: { kind: 'after', targetId: 'T-002' } },
  ])('returns no change for $name', ({ taskId, move }) => {
    expect(planMove(orderQueue(fiveQueued()), taskId, move)).toEqual([]);
  });

  it('moving to the top past a0 yields a key that sorts first by code point', () => {
    const ordered = orderQueue(fiveQueued());

    const [change] = planMove(ordered, 'T-005', { kind: 'top' });

    expect(change?.taskId).toBe('T-005');
    expect((change?.queueRank ?? '') < 'a0').toBe(true);
  });

  it('returns the repairs of unranked tasks together with the move', () => {
    const ordered = orderQueue([queued('T-001', 'a0'), queued('T-002'), queued('T-003')]);

    const changes = planMove(ordered, 'T-003', { kind: 'top' });

    expect(changes.map(change => change.taskId).toSorted()).toEqual(['T-002', 'T-003']);
    expect(ids(orderQueue(withRanks(ordered, changes)))).toEqual(['T-003', 'T-001', 'T-002']);
  });

  it.each<{ name: string; taskId: string; move: QueueMove; message: RegExp }>([
    {
      name: 'a task that is not queued',
      taskId: 'T-009',
      move: { kind: 'up' },
      message: /^T-009 has started; only queued tasks can change\.$/,
    },
    {
      name: 'a target that is not queued',
      taskId: 'T-001',
      move: { kind: 'before', targetId: 'T-009' },
      message: /^T-009 is not queued; place T-001 relative to a queued task\.$/,
    },
    {
      name: 'a target equal to the task',
      taskId: 'T-002',
      move: { kind: 'after', targetId: 'T-002' },
      message: /^T-002 cannot move relative to itself\.$/,
    },
  ])('rejects $name', ({ taskId, move, message }) => {
    const ordered = orderQueue(fiveQueued());

    expect(() => planMove(ordered, taskId, move)).toThrow(FactoryError);
    expect(() => planMove(ordered, taskId, move)).toThrow(message);
  });

  it('keeps ranks distinct and short over 1,000 alternating up and down moves', () => {
    let tasks = fiveQueued();
    const initialLength = Math.max(...tasks.map(task => (task.queueRank ?? '').length));

    for (let step = 0; step < 1000; step += 1) {
      const changes = planMove(orderQueue(tasks), 'T-003', { kind: step % 2 === 0 ? 'up' : 'down' });
      expect(changes.map(change => change.taskId)).toEqual(['T-003']);
      tasks = withRanks(tasks, changes);
    }

    const ranks = tasks.map(task => task.queueRank ?? '');
    expect(new Set(ranks).size).toBe(ranks.length);
    expect(ids(orderQueue(tasks))).toEqual(['T-001', 'T-002', 'T-003', 'T-004', 'T-005']);
    expect(Math.max(...ranks.map(rank => rank.length))).toBeLessThanOrEqual(initialLength + 2);
  });
});

describe('ranksAt', () => {
  function orderWith(tasks: readonly TaskState[], rank: string | undefined): string[] {
    const ordered = orderQueue(tasks);
    const { repairs, queueRanks } = ranksAt(ordered, { rank, count: 2 });
    const added = queueRanks.map((queueRank, index) => queued(`T-10${index}`, queueRank));

    return ids(orderQueue([...withRanks(ordered, repairs), ...added]));
  }

  it.each([
    { name: 'between two tasks', rank: 'a1V', expected: ['T-001', 'T-002', 'T-100', 'T-101', 'T-003'] },
    { name: 'after a task with the same rank', rank: 'a1', expected: ['T-001', 'T-002', 'T-100', 'T-101', 'T-003'] },
    { name: 'above every task', rank: 'Zz', expected: ['T-100', 'T-101', 'T-001', 'T-002', 'T-003'] },
    { name: 'below every task', rank: 'a9', expected: ['T-001', 'T-002', 'T-003', 'T-100', 'T-101'] },
    { name: 'at the top without a rank', rank: undefined, expected: ['T-100', 'T-101', 'T-001', 'T-002', 'T-003'] },
  ])('places new tasks $name, in order', ({ rank, expected }) => {
    expect(orderWith(fiveQueued().slice(0, 3), rank)).toEqual(expected);
  });

  it('ranks tasks for an empty queue', () => {
    expect(ranksAt([], { rank: 'a3', count: 2 })).toEqual({ repairs: [], queueRanks: ['a0', 'a1'] });
  });

  it('repairs unranked tasks so the new ones land above them', () => {
    expect(orderWith([queued('T-001', 'a0'), queued('T-002')], 'a0')).toEqual(['T-001', 'T-100', 'T-101', 'T-002']);
  });
});

describe('bottomRank', () => {
  it('ranks a new task after every queued task', () => {
    const { repairs, queueRank } = bottomRank(orderQueue(fiveQueued()));

    expect(repairs).toEqual([]);
    expect(queueRank > 'a4').toBe(true);
  });

  it('starts an empty queue at a0', () => {
    expect(bottomRank([])).toEqual({ repairs: [], queueRank: 'a0' });
  });

  it('repairs unranked tasks so the new task lands below them', () => {
    const ordered = orderQueue([queued('T-001'), queued('T-002')]);

    const { repairs, queueRank } = bottomRank(ordered);
    const withNew = [...withRanks(ordered, repairs), queued('T-003', queueRank)];

    expect(repairs.map(change => change.taskId)).toEqual(['T-001', 'T-002']);
    expect(ids(orderQueue(withNew))).toEqual(['T-001', 'T-002', 'T-003']);
  });
});

describe('waitsFor', () => {
  it('lists dependencies that are not done, counting unknown ids as not done', () => {
    const waiting = queued('T-004', 'a0', { dependsOn: ['T-001', 'T-002', 'T-003'] });

    const tasks = [
      EngineFixtures.task({ id: 'T-001', status: 'done' }),
      EngineFixtures.task({ id: 'T-002', status: 'awaiting_gate' }),
      waiting,
    ];

    expect(waitsFor(waiting, tasksById(tasks))).toEqual(['T-002', 'T-003']);
  });
});

describe('requireOpen', () => {
  it.each(['done', 'cancelled'] as const)('rejects a %s task', status => {
    expect(() => {
      requireOpen(EngineFixtures.task({ id: 'T-012', status }));
    }).toThrow(new FactoryError(`T-012 is ${status}; what it waits for can no longer change.`));
  });

  it.each(['ready', 'running', 'awaiting_gate', 'paused', 'blocked', 'failed'] as const)(
    'accepts a task that is %s',
    status => {
      expect(() => {
        requireOpen(EngineFixtures.task({ status }));
      }).not.toThrow();
    }
  );
});

describe('dependencyLinks', () => {
  const finished = EngineFixtures.task({ id: 'T-001', status: 'done' });
  const working = EngineFixtures.task({ id: 'T-002', status: 'running', dependsOn: ['T-404', 'T-001'] });

  const dependents = [
    queued('T-003', 'a0', { dependsOn: ['T-001', 'T-002'] }),
    EngineFixtures.task({ id: 'T-004', status: 'cancelled', dependsOn: ['T-002'] }),
    EngineFixtures.task({ id: 'T-005', status: 'paused', dependsOn: ['T-002'] }),
  ];

  const tasks = [finished, working, ...dependents];

  it('lists unfinished dependencies and the open tasks that wait for the task', () => {
    expect(dependencyLinks(working, tasks)).toEqual({ waitsFor: ['T-404'], neededBy: ['T-003', 'T-005'] });
  });

  it('is empty for a done task, because nothing waits for it any more', () => {
    expect(dependencyLinks(finished, tasks)).toEqual({ waitsFor: [], neededBy: [] });
  });
});

describe('checkDependency', () => {
  const tasks = [
    queued('T-001', 'a0'),
    queued('T-002', 'a1', { dependsOn: ['T-001'] }),
    queued('T-003', 'a2', { dependsOn: ['T-002'] }),
    EngineFixtures.task({ id: 'T-004', status: 'cancelled' }),
    EngineFixtures.task({ id: 'T-005', status: 'split' }),
  ];

  it('accepts a dependency that forms no cycle', () => {
    expect(() => {
      checkDependency(tasksById(tasks), 'T-003', 'T-001');
    }).not.toThrow();
  });

  it('accepts a dependency whose only path back runs through a done task', () => {
    const throughDone = [
      queued('T-001', 'a0'),
      EngineFixtures.task({ id: 'T-002', status: 'done', dependsOn: ['T-001'] }),
      queued('T-003', 'a1', { dependsOn: ['T-002'] }),
    ];

    expect(() => {
      checkDependency(tasksById(throughDone), 'T-001', 'T-003');
    }).not.toThrow();
  });

  it.each([
    { name: 'an unknown id', taskId: 'T-002', dependencyId: 'T-009', message: 'T-009 does not exist.' },
    { name: 'a self-dependency', taskId: 'T-002', dependencyId: 'T-002', message: 'T-002 cannot wait for itself.' },
    {
      name: 'a cancelled task',
      taskId: 'T-002',
      dependencyId: 'T-004',
      message: 'T-004 is cancelled; nothing can wait for it.',
    },
    {
      name: 'a split task',
      taskId: 'T-002',
      dependencyId: 'T-005',
      message: 'T-005 was split; wait for its parts instead.',
    },
    {
      name: 'a direct cycle',
      taskId: 'T-001',
      dependencyId: 'T-002',
      message: 'T-001 -> T-002 -> T-001 would form a cycle.',
    },
    {
      name: 'a longer cycle',
      taskId: 'T-001',
      dependencyId: 'T-003',
      message: 'T-001 -> T-003 -> T-002 -> T-001 would form a cycle.',
    },
  ])('rejects $name', ({ taskId, dependencyId, message }) => {
    expect(() => {
      checkDependency(tasksById(tasks), taskId, dependencyId);
    }).toThrow(FactoryError);

    expect(() => {
      checkDependency(tasksById(tasks), taskId, dependencyId);
    }).toThrow(message);
  });
});

describe('withRanks', () => {
  it('rewrites the rank of each changed task and leaves the rest alone', () => {
    const tasks = [queued('T-001', 'a0'), queued('T-002', 'a1')];

    const ranked = withRanks(tasks, [{ taskId: 'T-002', queueRank: 'Zz' }]);

    expect(ranked.map(task => [task.id, task.queueRank])).toEqual([
      ['T-001', 'a0'],
      ['T-002', 'Zz'],
    ]);
  });
});

describe('queueEntries', () => {
  it('numbers queued tasks in order with what each waits for and its hold', () => {
    const tasks = [
      EngineFixtures.task({ id: 'T-001', status: 'running' }),
      queued('T-002', 'a1', { hold: { source: 'cli' } }),
      queued('T-003', 'a0', { dependsOn: ['T-001'] }),
    ];

    const entries = queueEntries(tasks).map(entry => ({ ...entry, task: entry.task.id }));

    expect(entries).toEqual([
      { task: 'T-003', position: 1, waitsFor: ['T-001'] },
      { task: 'T-002', position: 2, waitsFor: [], hold: { source: 'cli' } },
    ]);
  });
});

describe('queueStatus', () => {
  it.each([
    { name: 'eligible', entry: { waitsFor: [] }, expected: 'queued' },
    { name: 'waiting', entry: { waitsFor: ['T-001'] }, expected: 'waiting' },
    { name: 'held and waiting', entry: { waitsFor: ['T-001'], hold: { source: 'cli' as const } }, expected: 'held' },
  ])('$name -> $expected', ({ entry, expected }) => {
    expect(queueStatus(entry)).toBe(expected);
  });
});
