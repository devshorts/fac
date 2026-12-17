import { describe, expect, it } from 'vitest';

import type { RunKind, TaskState, TaskStatus } from '../tasks/task-state.js';

import { EngineFixtures, FIXTURE_CREATED_AT, FIXTURE_NOW } from '../testing/engine-fixtures.js';
import { isPastDependencyWait, settleDependencyWait, willWaitForDependencies } from './dependency-wait.js';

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
    return settleDependencyWait({ task, workflow: kitchen, openDependencies, now: FIXTURE_NOW });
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
});

describe('isPastDependencyWait and willWaitForDependencies', () => {
  it.each<{ name: string; task: TaskState; past: boolean }>([
    { name: 'an earlier stage that waits', task: taskAt('shop', 'running', 'command'), past: false },
    { name: 'between the stages that wait', task: taskAt('cook', 'running', 'command'), past: false },
    { name: 'ready at the last one', task: taskAt('serve', 'ready'), past: false },
    { name: 'waiting at the last one', task: taskAt('serve', 'awaiting_tasks'), past: false },
    { name: 'waiting there again after a send-back', task: taskAt('serve', 'awaiting_tasks', 'command'), past: false },
    { name: 'paused before the last one ran', task: taskAt('serve', 'paused'), past: false },
    { name: 'failed with no run of the last one', task: taskAt('serve', 'failed'), past: false },
    { name: 'the last one only skipped', task: taskAt('serve', 'paused', 'skipped'), past: false },
    { name: 'a stage the workflow no longer has', task: taskAt('gone', 'running', 'command'), past: false },
    { name: 'failed after the last one ran', task: taskAt('serve', 'failed', 'command'), past: true },
    { name: 'the last one running', task: taskAt('serve', 'running'), past: true },
    { name: 'at the gate of the last one', task: taskAt('serve', 'awaiting_gate'), past: true },
    { name: 'a later stage', task: taskAt('wash', 'ready'), past: true },
  ])('$name: past is $past', ({ task, past }) => {
    expect(isPastDependencyWait(kitchen, task)).toBe(past);
    expect(willWaitForDependencies(kitchen, task)).toBe(!past);
  });

  it('are both false when no stage waits', () => {
    const task = taskAt('serve', 'running', 'command');

    expect(isPastDependencyWait(carefree, task)).toBe(false);
    expect(willWaitForDependencies(carefree, task)).toBe(false);
  });
});
