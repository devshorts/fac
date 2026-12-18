import { describe, expect, it } from 'vitest';

import type { StageResult } from '../engine-contracts.js';

import { ENDABLE_STATUSES, type InboxEvent, type TaskState, TaskStatusSchema } from '../../tasks/task-state.js';
import { EngineFixtures, FIXTURE_NOW } from '../../testing/engine-fixtures.js';
import { applyInboxEvent, applyStageResult } from './transitions.js';

const workflow = EngineFixtures.standardWorkflow();
const AT = '2026-01-01T12:00:00.000Z';
const NOTE = 'no change needed (planner at plan): works as designed';
const NO_CHANGES = { by: 'planner', stage: 'plan', reason: 'works as designed' };
const SIGNAL: StageResult = { kind: 'no-changes', persona: 'planner', reason: 'works as designed' };
const DONE: InboxEvent = { type: 'done', at: AT, source: 'cli', reason: 'already fixed' };

/** State an earlier round left that must not reach cleanup. */
const LEFTOVERS: Partial<TaskState> = {
  pendingFeedback: 'fix it',
  conflictFix: { stage: 'pr', skips: ['review'] },
  lastFailure: { stage: 'review', reason: 'verdict FAIL', context: 'fix the bug' },
};

function stageResult(task: TaskState, result: StageResult): TaskState {
  return applyStageResult({ task, workflow, result, now: FIXTURE_NOW });
}

function inbox(task: TaskState, event: InboxEvent): TaskState {
  return applyInboxEvent({ task, workflow, event, now: FIXTURE_NOW }).task;
}

function expectNoLeftovers(task: TaskState): void {
  expect(task).not.toHaveProperty('pendingFeedback');
  expect(task).not.toHaveProperty('conflictFix');
  expect(task).not.toHaveProperty('lastFailure');
}

describe('a no-changes result', () => {
  it('records who, where and why, and moves on without the leftovers of earlier rounds', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'plan', ...LEFTOVERS }), SIGNAL);

    expect(after).toMatchObject({ stage: 'synth', status: 'ready', note: NOTE, noChanges: NO_CHANGES });
    expectNoLeftovers(after);
  });

  it('passes a human gate', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'review' }), SIGNAL);

    expect(after).toMatchObject({ stage: 'pr', status: 'ready' });
  });

  it('ends the task with the note when cleanup passes', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'cleanup', noChanges: NO_CHANGES }), { kind: 'pass' });

    expect(after).toMatchObject({ status: 'done', note: NOTE });
  });

  it('ends with the original note after a cleanup that blocked and was resumed', () => {
    const cleaning = EngineFixtures.task({ stage: 'cleanup', noChanges: NO_CHANGES });
    const blocked = stageResult(cleaning, { kind: 'fail', reason: 'worktree is locked', failureContext: 'locked' });

    const after = stageResult(inbox(blocked, { type: 'resume', at: AT }), { kind: 'pass' });

    expect(blocked).toMatchObject({ status: 'blocked', note: 'worktree is locked' });
    expect(after).toMatchObject({ status: 'done', note: NOTE });
  });
});

describe('a done event', () => {
  it.each(ENDABLE_STATUSES)('makes a task that is %s ready to end', status => {
    const after = inbox(EngineFixtures.task({ stage: 'review', status, ...LEFTOVERS }), DONE);

    expect(after).toMatchObject({
      status: 'ready',
      note: 'no change needed (cli at review): already fixed',
      noChanges: { by: 'cli', stage: 'review', reason: 'already fixed' },
      updatedAt: FIXTURE_NOW,
    });

    expectNoLeftovers(after);
  });

  it('moves past the gate the task waits at', () => {
    expect(inbox(EngineFixtures.task({ stage: 'review', status: 'awaiting_gate' }), DONE).stage).toBe('pr');
  });

  it('drops the mark of a gate that fac held', () => {
    const held = EngineFixtures.task({
      stage: 'review',
      status: 'awaiting_gate',
      gateHeldByFac: true,
      beforeGateFailed: true,
    });

    expect(inbox(held, DONE)).not.toHaveProperty('gateHeldByFac');
    expect(inbox(held, DONE)).not.toHaveProperty('beforeGateFailed');
  });

  it('keeps the stage of a stopped task, so that the stage is skipped', () => {
    expect(inbox(EngineFixtures.task({ stage: 'review', status: 'blocked' }), DONE).stage).toBe('review');
  });

  it.each(TaskStatusSchema.options.filter(status => !ENDABLE_STATUSES.includes(status)))(
    'is ignored while the task is %s',
    status => {
      const before = EngineFixtures.task({ stage: 'review', status });

      expect(inbox(before, DONE)).toBe(before);
    }
  );
});

describe('resuming a task that was ending', () => {
  const blocked = EngineFixtures.task({ stage: 'cleanup', status: 'blocked', noChanges: NO_CHANGES });

  it.each([
    { name: 'without a stage', event: { type: 'resume', at: AT } },
    { name: 'from the current stage', event: { type: 'resume', from: 'cleanup', at: AT } },
  ] satisfies { name: string; event: InboxEvent }[])('keeps ending it $name', ({ event }) => {
    expect(inbox(blocked, event).noChanges).toEqual(NO_CHANGES);
  });

  it('goes back to work from an earlier stage', () => {
    const after = inbox(blocked, { type: 'resume', from: 'build', at: AT });

    expect(after).toMatchObject({ stage: 'build', status: 'ready' });
    expect(after).not.toHaveProperty('noChanges');
  });
});
