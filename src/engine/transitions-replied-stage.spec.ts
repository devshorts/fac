import { describe, expect, it } from 'vitest';

import type { InboxEvent, TaskState } from '../tasks/task-state.js';
import type { StageResult } from './engine-contracts.js';

import { EngineFixtures, FIXTURE_NOW } from '../testing/engine-fixtures.js';
import { applyInboxEvent, applyStageResult } from './transitions.js';

const workflow = EngineFixtures.standardWorkflow();
const AT = '2026-01-01T12:00:00.000Z';
const PAUSE: InboxEvent = { type: 'pause', at: AT };
const RESUME: InboxEvent = { type: 'resume', at: AT };
const FAIL: StageResult = { kind: 'fail', reason: 'verdict FAIL', failureContext: 'fix the bug' };

const CONFLICT: StageResult = {
  kind: 'conflict',
  reason: 'rebase conflict',
  files: ['a.ts'],
  failureContext: 'a.ts conflicts',
};

/** Applies the results and events in order. */
function after(task: TaskState, ...steps: readonly (InboxEvent | StageResult)[]): TaskState {
  return steps.reduce(
    (state, step) =>
      'kind' in step
        ? applyStageResult({ task: state, workflow, result: step, now: FIXTURE_NOW })
        : applyInboxEvent({ task: state, workflow, event: step, now: FIXTURE_NOW }).task,
    task
  );
}

/** A task whose stage runs because of a reply at its gate. */
function replied(overrides: Partial<TaskState> = {}): TaskState {
  return EngineFixtures.task({ stage: 'review', repliedStage: overrides.stage ?? 'review', ...overrides });
}

describe('the stage a reply was sent to', () => {
  it('is recorded by the reply', () => {
    const waiting = EngineFixtures.task({ stage: 'review', status: 'awaiting_gate' });

    const revised = after(waiting, { type: 'reply', stage: 'review', text: 'again', at: AT });

    expect(revised).toMatchObject({ status: 'ready', stage: 'review', repliedStage: 'review' });
  });

  it.each<{ name: string; task?: TaskState; steps: (InboxEvent | StageResult)[] }>([
    { name: 'a stopped run and a resume', steps: [{ kind: 'stopped' }, RESUME] },
    { name: 'a run error and a resume', steps: [{ kind: 'error', reason: 'exited with code 2' }, RESUME] },
    {
      name: 'a blocked run and a resume',
      steps: [{ kind: 'blocked', reason: 'no signing key', failureContext: 'no key' }, RESUME],
    },
    { name: 'a fail beyond maxLoops and a resume', task: replied({ loops: { review: 2 } }), steps: [FAIL, RESUME] },
    { name: 'a pause and a resume', steps: [PAUSE, RESUME] },
    { name: 'a pause and a resume from the same stage', steps: [PAUSE, { ...RESUME, from: 'review' }] },
  ])('stays after $name', ({ task = replied(), steps }) => {
    expect(after(task, ...steps)).toMatchObject({ status: 'ready', stage: 'review', repliedStage: 'review' });
  });

  it.each<{
    name: string;
    task?: TaskState;
    steps: (InboxEvent | StageResult)[];
    rests: Pick<TaskState, 'stage' | 'status'>;
  }>([
    {
      name: 'the stage waits at its gate again',
      steps: [{ kind: 'pass' }],
      rests: { stage: 'review', status: 'awaiting_gate' },
    },
    { name: 'the stage is skipped', steps: [{ kind: 'skipped' }], rests: { stage: 'pr', status: 'ready' } },
    {
      name: 'no change is needed',
      steps: [{ kind: 'no-changes', persona: 'reviewer', reason: 'works as designed' }],
      rests: { stage: 'pr', status: 'ready' },
    },
    { name: 'a fail goes back to onFail', steps: [FAIL], rests: { stage: 'build', status: 'ready' } },
    {
      name: 'a conflict goes back to onFail',
      task: replied({ stage: 'pr' }),
      steps: [CONFLICT],
      rests: { stage: 'build', status: 'ready' },
    },
    {
      name: 'the last stage passes',
      task: replied({ stage: 'cleanup' }),
      steps: [{ kind: 'pass' }],
      rests: { stage: 'cleanup', status: 'done' },
    },
    {
      name: 'the task is cancelled',
      steps: [{ type: 'cancel', source: 'cli', at: AT }],
      rests: { stage: 'review', status: 'cancelled' },
    },
    {
      name: 'a person ends the paused task',
      steps: [PAUSE, { type: 'done', source: 'cli', reason: 'already fixed', at: AT }],
      rests: { stage: 'review', status: 'ready' },
    },
    {
      name: 'the task resumes from an earlier stage',
      steps: [PAUSE, { ...RESUME, from: 'build' }],
      rests: { stage: 'build', status: 'ready' },
    },
  ])('is dropped when $name', ({ task = replied(), steps, rests }) => {
    const moved = after(task, ...steps);

    expect(moved).toMatchObject(rests);
    expect(moved).not.toHaveProperty('repliedStage');
  });
});
