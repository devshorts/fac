import { describe, expect, it } from 'vitest';

import type { InboxEvent, TaskState } from '../../../tasks/task-state.js';
import type { StageResult } from '../../engine-contracts.js';

import { EngineFixtures, FIXTURE_NOW } from '../../../testing/engine-fixtures.js';
import { applyInboxEvent, applyStageResult } from '../transitions.js';

const AT = '2026-01-01T12:00:00.000Z';

const FAIL: StageResult = { kind: 'fail', reason: 'push failed', failureContext: 'tail' };

const CONFLICT: StageResult = {
  kind: 'conflict',
  reason: 'command exited with code 1',
  files: ['a.ts'],
  failureContext: 'rebase conflict: x',
};

const workflow = EngineFixtures.workflow({
  stages: [
    { name: 'plan', description: 'Plan', persona: 'planner' },
    { name: 'build', description: 'Build', persona: 'builder', gate: 'human' },
    { name: 'ship', description: 'Ship', run: 'true', onFail: 'build' },
  ],
});

function apply(task: TaskState, result: StageResult): TaskState {
  return applyStageResult({ task, workflow, result, now: FIXTURE_NOW });
}

function send(task: TaskState, event: InboxEvent): TaskState {
  return applyInboxEvent({ task, workflow, event, now: FIXTURE_NOW }).task;
}

/** A task that `result` at ship sent back to build. */
function sentBack(result: StageResult = FAIL): TaskState {
  return apply(EngineFixtures.task({ stage: 'ship' }), result);
}

function approved(task: TaskState): TaskState {
  return send(apply(task, { kind: 'pass' }), { type: 'approve', stage: task.stage, at: AT });
}

describe('low-effort fixes across transitions', () => {
  it.each([FAIL, CONFLICT])('a $kind sends the task back for a low-effort fix', result => {
    expect(sentBack(result)).toMatchObject({ stage: 'build', status: 'ready', lowEffortFixes: { build: 'active' } });
  });

  it('a failure after a conflict fix goes to the default model', () => {
    const again = apply(approved(sentBack(CONFLICT)), FAIL);

    expect(again).toMatchObject({ stage: 'build', status: 'ready', lowEffortFixes: { build: 'spent' } });
  });

  it('a conflict after a failure fix or an earlier conflict still uses low effort', () => {
    const conflictAfterFailure = apply(approved(sentBack(FAIL)), CONFLICT);
    const secondConflict = apply(approved(conflictAfterFailure), CONFLICT);

    expect(conflictAfterFailure).toMatchObject({
      stage: 'build',
      status: 'ready',
      lowEffortFixes: { build: 'active' },
    });

    expect(secondConflict).toMatchObject({ stage: 'build', status: 'ready', lowEffortFixes: { build: 'active' } });
  });

  it('settles once the fixed stage is approved', () => {
    expect(approved(sentBack())).toMatchObject({ stage: 'ship', lowEffortFixes: { build: 'spent' } });
  });

  it('settles when the fixed stage was the last one', () => {
    const last = EngineFixtures.task({ stage: 'ship', lowEffortFixes: { ship: 'active' } });

    expect(apply(last, { kind: 'pass' })).toMatchObject({ status: 'done', lowEffortFixes: { ship: 'spent' } });
  });

  it('a reply at the gate settles the fix', () => {
    const gated = apply(sentBack(), { kind: 'pass' });

    const revised = send(gated, { type: 'reply', stage: 'build', text: 'rename it', at: AT });

    expect(revised).toMatchObject({ stage: 'build', status: 'ready', lowEffortFixes: { build: 'spent' } });
  });

  it('a message at the gate keeps the fix', () => {
    const gated = apply(sentBack(), { kind: 'pass' });

    const asked = send(gated, { type: 'message', text: 'why rename it?', at: AT });

    expect(asked).toEqual(gated);
  });

  it.each(['build', 'plan'])('resume --from %s settles the fix', from => {
    const paused = send(sentBack(), { type: 'pause', at: AT });

    expect(send(paused, { type: 'resume', from, at: AT })).toMatchObject({
      stage: from,
      lowEffortFixes: { build: 'spent' },
    });
  });

  it.each<{ name: string; interrupt: (task: TaskState) => TaskState }>([
    { name: 'pause', interrupt: task => send(task, { type: 'pause', at: AT }) },
    { name: 'stop', interrupt: task => send(task, { type: 'stop', at: AT }) },
    { name: 'a stopped run', interrupt: task => apply(task, { kind: 'stopped' }) },
    { name: 'an error', interrupt: task => apply(task, { kind: 'error', reason: 'exit 2' }) },
  ])('resume after $name keeps the low-effort fix', ({ interrupt }) => {
    const resumed = send(interrupt(sentBack()), { type: 'resume', at: AT });

    expect(resumed).toMatchObject({ stage: 'build', status: 'ready', lowEffortFixes: { build: 'active' } });
  });

  it('a blocked send-back starts no fix', () => {
    const blocked = apply(EngineFixtures.task({ stage: 'ship', loops: { ship: 2 } }), FAIL);

    expect(blocked.status).toBe('blocked');
    expect(blocked).not.toHaveProperty('lowEffortFixes');
  });

  it('a spent fix stays spent after the blocked task resumes', () => {
    const task = EngineFixtures.task({ stage: 'ship', loops: { ship: 2 }, lowEffortFixes: { build: 'spent' } });

    const resumed = send(apply(task, FAIL), { type: 'resume', at: AT });

    expect(resumed).toMatchObject({ status: 'ready', lowEffortFixes: { build: 'spent' } });
    expect(apply(resumed, FAIL)).toMatchObject({ stage: 'build', lowEffortFixes: { build: 'spent' } });
  });
});
