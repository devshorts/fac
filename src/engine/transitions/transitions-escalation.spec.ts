import { describe, expect, it } from 'vitest';

import type { TaskState } from '../../tasks/task-state.js';
import type { StageResult } from '../engine-contracts.js';

import { EngineFixtures, FIXTURE_NOW } from '../../testing/engine-fixtures.js';
import { applyInboxEvent, applyStageResult } from './transitions.js';

const FAIL: StageResult = { kind: 'fail', reason: 'planner did not write plan.md', failureContext: 'no plan.md' };
const CONFLICT: StageResult = { kind: 'conflict', reason: 'exit 1', files: ['a.ts'], failureContext: 'conflict' };

const workflow = EngineFixtures.workflow({
  maxCycles: 5,
  stages: [
    { name: 'plan', description: 'Plan', persona: 'planner', escalate: [{ after: 2, model: 'opus' }] },
    { name: 'build', description: 'Build', persona: 'builder', escalate: [{ after: 1, model: 'opus' }] },
    { name: 'lint', description: 'Lint', persona: 'linter' },
    { name: 'ship', description: 'Ship', run: 'true', onFail: 'build' },
    { name: 'check', description: 'Check', run: 'true', onFail: 'lint' },
  ],
});

function apply(task: TaskState, result: StageResult): TaskState {
  return applyStageResult({ task, workflow, result, now: FIXTURE_NOW });
}

describe('failures a stage escalates on', () => {
  it('a later stage that fails back counts against the stage it names', () => {
    const once = apply(EngineFixtures.task({ stage: 'ship' }), FAIL);
    const twice = apply({ ...once, stage: 'ship' }, FAIL);

    expect(once).toMatchObject({ stage: 'build', status: 'ready', stageFailures: { build: 1 } });
    expect(twice.stageFailures).toEqual({ build: 2 });
  });

  it.each([
    { name: 'a rebase conflict', stage: 'ship', result: CONFLICT },
    { name: 'a failure sent to a stage without escalate', stage: 'check', result: FAIL },
  ] as const)('$name does not count', ({ stage, result }) => {
    expect(apply(EngineFixtures.task({ stage }), result as StageResult)).not.toHaveProperty('stageFailures');
  });

  it('a run error on a stage that escalates runs the stage again on its next step, then fails', () => {
    const error: StageResult = { kind: 'error', reason: 'intake exited with code 1' };

    const once = apply(EngineFixtures.task({ stage: 'build' }), error);
    const spent = apply(once, error);

    expect(once).toMatchObject({
      stage: 'build',
      status: 'ready',
      stageFailures: { build: 1 },
      cycles: 0,
      note: 'intake exited with code 1; running it again on the next step',
    });

    expect(spent).toMatchObject({ stage: 'build', status: 'failed', stageFailures: { build: 1 }, note: error.reason });
  });

  it('a run error on a stage that left the workflow fails the task', () => {
    const after = apply(EngineFixtures.task({ stage: 'gone' }), { kind: 'error', reason: 'unknown stage "gone"' });

    expect(after).toMatchObject({ status: 'failed', note: 'unknown stage "gone"' });
  });

  it('a run error on a stage without escalate fails the task at once', () => {
    const after = apply(EngineFixtures.task({ stage: 'lint' }), { kind: 'error', reason: 'exit 1' });

    expect(after).toMatchObject({ status: 'failed', note: 'exit 1' });
    expect(after).not.toHaveProperty('stageFailures');
  });

  it('a stage without onFail runs again until its last step has failed too', () => {
    const once = apply(EngineFixtures.task({ stage: 'plan' }), FAIL);
    const twice = apply(once, FAIL);
    const spent = apply(twice, FAIL);

    expect(once).toMatchObject({
      stage: 'plan',
      status: 'ready',
      stageFailures: { plan: 1 },
      failureFeedback: 'no plan.md',
      lastFailure: { stage: 'plan' },
      cycles: 0,
    });

    expect(twice).toMatchObject({ stage: 'plan', status: 'ready', stageFailures: { plan: 2 } });
    expect(spent).toMatchObject({ status: 'blocked', stageFailures: { plan: 2 }, note: FAIL.reason });
  });

  it('a resume keeps the count, so the stage stays escalated', () => {
    const blocked = apply(EngineFixtures.task({ stage: 'plan', stageFailures: { plan: 2 } }), FAIL);

    const { task } = applyInboxEvent({
      task: blocked,
      workflow,
      event: { type: 'resume', at: FIXTURE_NOW },
      now: FIXTURE_NOW,
    });

    expect(task).toMatchObject({ status: 'ready', stageFailures: { plan: 2 } });
  });
});
