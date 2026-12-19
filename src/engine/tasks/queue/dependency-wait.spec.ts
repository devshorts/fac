import { describe, expect, it } from 'vitest';

import type { StageHold } from '../../../queue/stage-holds.js';
import type { RunKind, TaskState, TaskStatus } from '../../../tasks/task-state.js';

import { EngineFixtures, FIXTURE_CREATED_AT, FIXTURE_NOW } from '../../../testing/engine-fixtures.js';
import {
  isPastDependencyWait,
  nextDependencyWait,
  openDependencyProblem,
  settleDependencyWait,
  willWaitForDependencies,
} from './dependency-wait.js';

const PLAIN = { description: 'Does its part', run: 'true' };
const WAITS = { ...PLAIN, waitForDependencies: true };

const kitchen = EngineFixtures.workflow({
  stages: [
    { name: 'shop', ...WAITS },
    { name: 'cook', ...PLAIN },
    { name: 'serve', ...WAITS },
    { name: 'wash', ...PLAIN },
  ],
});

const carefree = EngineFixtures.workflow({ stages: [{ name: 'serve', ...PLAIN }] });

function taskAt(stage: string, status: TaskStatus, ...runKinds: RunKind[]): TaskState {
  const runs = runKinds.map(kind => EngineFixtures.run({ stage, kind, startedAt: FIXTURE_CREATED_AT }));

  return EngineFixtures.task({ stage, status, runs });
}

describe('settleDependencyWait', () => {
  function settle(task: TaskState, openDependencies: string[]): TaskState {
    return settleDependencyWait({
      task,
      workflow: kitchen,
      openDependencies,
      hold: undefined,
      overdueConflict: undefined,
      now: FIXTURE_NOW,
    });
  }

  it.each<{ stage: string; status: TaskStatus; open: string[]; expected: TaskStatus }>([
    { stage: 'serve', status: 'ready', open: ['T-002'], expected: 'awaiting_tasks' },
    { stage: 'serve', status: 'ready', open: [], expected: 'running' },
    { stage: 'serve', status: 'awaiting_tasks', open: [], expected: 'running' },
    { stage: 'cook', status: 'awaiting_tasks', open: ['T-002'], expected: 'ready' },
  ])('moves a $status task at $stage with $open open to $expected', ({ stage, status, open, expected }) => {
    const task = taskAt(stage, status);

    expect(settle(task, open)).toEqual({ ...task, status: expected, updatedAt: FIXTURE_NOW });
  });

  it.each<{ stage: string; status: TaskStatus }>([
    { stage: 'serve', status: 'awaiting_tasks' },
    { stage: 'cook', status: 'ready' },
    { stage: 'gone', status: 'ready' },
    { stage: 'serve', status: 'running' },
    { stage: 'serve', status: 'awaiting_gate' },
    { stage: 'serve', status: 'paused' },
    { stage: 'serve', status: 'blocked' },
    { stage: 'serve', status: 'failed' },
    { stage: 'serve', status: 'done' },
    { stage: 'serve', status: 'cancelled' },
  ])('returns the same $status task at $stage', ({ stage, status }) => {
    const task = taskAt(stage, status);

    expect(settle(task, ['T-002'])).toBe(task);
  });

  it('never holds a task that needs no change', () => {
    const noChanges = { by: 'planner', stage: 'cook', reason: 'works as designed' };
    const ready = { ...taskAt('serve', 'ready'), noChanges };
    const waiting = { ...taskAt('serve', 'awaiting_tasks'), noChanges };

    expect(settle(ready, ['T-002'])).toBe(ready);
    expect(settle(waiting, ['T-002'])).toEqual({ ...waiting, status: 'ready', updatedAt: FIXTURE_NOW });
  });
});

describe('settleDependencyWait at a stage with waitForConflicts', () => {
  const HOLD: StageHold = { taskId: 'T-009', reason: 'conflict' };
  const EARLIER = '2026-01-01T12:00:00.000Z';

  const cautious = EngineFixtures.workflow({
    stages: [
      { name: 'cook', ...PLAIN, waitForConflicts: true },
      { name: 'serve', ...WAITS, waitForConflicts: { maxMinutes: 5 } },
    ],
  });

  function settle(
    task: TaskState,
    waits: { openDependencies?: string[]; hold?: StageHold; overdueConflict?: string }
  ): TaskState {
    const { openDependencies = [], hold, overdueConflict } = waits;

    return settleDependencyWait({
      task,
      workflow: cautious,
      openDependencies,
      hold,
      overdueConflict,
      now: FIXTURE_NOW,
    });
  }

  it('records when a hold began, and keeps that time', () => {
    const held = settle(taskAt('serve', 'ready'), { hold: HOLD });

    expect(held).toMatchObject({ status: 'awaiting_tasks', heldSince: FIXTURE_NOW });

    const waiting = { ...held, heldSince: EARLIER };
    expect(settle(waiting, { hold: HOLD })).toBe(waiting);
  });

  it('waits for an open dependency before a hold, without heldSince', () => {
    const held = { ...taskAt('serve', 'awaiting_tasks'), heldSince: EARLIER };

    const settled = settle(held, { openDependencies: ['T-002'], hold: HOLD });

    expect(settled.status).toBe('awaiting_tasks');
    expect(settled).not.toHaveProperty('heldSince');
  });

  it('ignores an open dependency at a stage that waits only for conflicts', () => {
    expect(settle(taskAt('cook', 'ready'), { openDependencies: ['T-002'] }).status).toBe('running');
  });

  it('goes on without heldSince or a note once nothing holds the task', () => {
    const settled = settle({ ...taskAt('serve', 'awaiting_tasks'), heldSince: EARLIER }, {});

    expect(settled.status).toBe('running');
    expect(settled).not.toHaveProperty('heldSince');
    expect(settled).not.toHaveProperty('note');
  });

  it('lets a task that needs no change past a hold', () => {
    const noChanges = { by: 'cli', stage: 'cook', reason: 'works as designed' };
    const held = { ...taskAt('serve', 'awaiting_tasks'), heldSince: EARLIER, noChanges };

    const settled = settle(held, { hold: HOLD });

    expect(settled.status).toBe('ready');
    expect(settled).not.toHaveProperty('heldSince');
  });

  it('adds the reason to the note when the task goes ahead of a conflict', () => {
    const held = { ...taskAt('serve', 'awaiting_tasks'), heldSince: EARLIER, note: 'An earlier line' };

    expect(settle(held, { overdueConflict: 'T-009' }).note).toBe(
      'An earlier line\nwent ahead after 5 minutes: T-009 has not merged its conflict fix'
    );
  });
});

describe('the wait ahead of a task', () => {
  it.each<{ name: string; task: TaskState; next: string | undefined }>([
    { name: 'an earlier stage that waits', task: taskAt('shop', 'running', 'command'), next: 'serve' },
    { name: 'between the stages that wait', task: taskAt('cook', 'running', 'command'), next: 'serve' },
    { name: 'ready at the last one', task: taskAt('serve', 'ready'), next: 'serve' },
    { name: 'waiting at the last one', task: taskAt('serve', 'awaiting_tasks'), next: 'serve' },
    {
      name: 'waiting there again after a send-back',
      task: taskAt('serve', 'awaiting_tasks', 'command'),
      next: 'serve',
    },
    { name: 'paused before the last one ran', task: taskAt('serve', 'paused'), next: 'serve' },
    { name: 'failed with no run of the last one', task: taskAt('serve', 'failed'), next: 'serve' },
    { name: 'the last one only skipped', task: taskAt('serve', 'paused', 'skipped'), next: 'serve' },
    { name: 'a stage the workflow no longer has', task: taskAt('gone', 'running', 'command'), next: 'shop' },
    { name: 'failed after the last one ran', task: taskAt('serve', 'failed', 'command'), next: undefined },
    { name: 'the last one running', task: taskAt('serve', 'running'), next: undefined },
    { name: 'at the gate of the last one', task: taskAt('serve', 'awaiting_gate'), next: undefined },
    {
      name: 'held by path rules before the last one',
      task: { ...taskAt('serve', 'awaiting_gate'), pathHold: { contents: { 'a.sql': 'a.sql@1' } } },
      next: 'serve',
    },
    {
      name: 'held by path rules there after an earlier run of it',
      task: { ...taskAt('serve', 'awaiting_gate', 'command'), pathHold: { contents: { 'a.sql': 'a.sql@1' } } },
      next: 'serve',
    },
    { name: 'a later stage', task: taskAt('wash', 'ready'), next: undefined },
    { name: 'ready at the first one', task: taskAt('shop', 'ready'), next: 'shop' },
  ])('$name: the next wait is $next', ({ task, next }) => {
    expect(nextDependencyWait(kitchen, task)).toBe(next);
    expect(willWaitForDependencies(kitchen, task)).toBe(next !== undefined);
    expect(isPastDependencyWait(kitchen, task)).toBe(next === undefined);
  });

  it('is absent, and not past either, when no stage waits', () => {
    const task = taskAt('serve', 'running', 'command');

    expect(nextDependencyWait(carefree, task)).toBeUndefined();
    expect(isPastDependencyWait(carefree, task)).toBe(false);
    expect(willWaitForDependencies(carefree, task)).toBe(false);
  });
});

describe('openDependencyProblem', () => {
  const queuedMessage =
    'T-001 waits for T-002, T-003; run `fac force-run T-001 --ignore-dependencies` to start it anyway.';

  const waitingMessage =
    'T-001 waits at "serve" for T-002, T-003; it goes on by itself when they are done. ' +
    '`fac queue after T-001 <dep> --remove` drops a dependency.';

  function problem(task: TaskState, openDependencies: string[], ignoreDependencies: boolean): string | undefined {
    return openDependencyProblem({ task: { ...task, id: 'T-001' }, openDependencies, ignoreDependencies });
  }

  it.each<{ name: string; task: TaskState; ignore: boolean; expected: string | undefined }>([
    { name: 'a queued task', task: taskAt('serve', 'ready'), ignore: false, expected: queuedMessage },
    { name: 'a queued task, ignored', task: taskAt('serve', 'ready'), ignore: true, expected: undefined },
    { name: 'a waiting task', task: taskAt('serve', 'awaiting_tasks'), ignore: false, expected: waitingMessage },
    {
      name: 'a waiting task, ignored',
      task: taskAt('serve', 'awaiting_tasks'),
      ignore: true,
      expected: waitingMessage,
    },
    { name: 'a ready task that ran', task: taskAt('serve', 'ready', 'command'), ignore: false, expected: undefined },
    { name: 'a stale task', task: taskAt('serve', 'running'), ignore: false, expected: undefined },
    { name: 'a paused task with no runs', task: taskAt('serve', 'paused'), ignore: false, expected: undefined },
  ])('for $name with open dependencies is $expected', ({ task, ignore, expected }) => {
    expect(problem(task, ['T-002', 'T-003'], ignore)).toBe(expected);
  });

  it.each<TaskStatus>(['ready', 'awaiting_tasks'])('is absent for a %s task with none open', status => {
    expect(problem(taskAt('serve', status), [], false)).toBeUndefined();
  });
});
