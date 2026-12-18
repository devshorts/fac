import { describe, expect, it } from 'vitest';

import type { Workflow } from '../../../config/schema.js';
import type { RunRecord } from '../../../tasks/task-state.js';

import { EngineFixtures } from '../../../testing/engine-fixtures.js';
import { SettableClockEnv } from '../../../testing/settable-clock-env.js';
import {
  costLimitHit,
  limitNote,
  limitText,
  runBudgetUsd,
  RunClock,
  taskCostUsd,
  taskLimitHit,
  withFreshAllowance,
} from './run-limits.js';

const START = '2026-01-01T00:00:00.000Z';

function workflow(limits: Workflow['limits']): Workflow {
  return EngineFixtures.workflow({ limits, stages: [{ name: 'plan', description: 'Plan', persona: 'planner' }] });
}

function runs(...costs: (number | undefined)[]): RunRecord[] {
  return costs.map(costUsd => EngineFixtures.run({ stage: 'plan', startedAt: START, costUsd }));
}

function minutesLater(minutes: number): Date {
  return new Date(Date.parse(START) + minutes * 60_000);
}

describe('the task limit', () => {
  const limited = workflow({ task: { maxCostUsd: 5 } });

  it('adds up the runs and counts one without a cost as 0', () => {
    expect(taskCostUsd(runs(1.5, undefined, 2))).toBe(3.5);
  });

  it('is reached at the limit, not below it', () => {
    expect(taskLimitHit({ runs: runs(4.99) }, limited)).toBeUndefined();

    expect(taskLimitHit({ runs: runs(3, 2) }, limited)).toEqual({
      scope: 'task',
      key: 'maxCostUsd',
      limit: 5,
      used: 5,
    });
  });

  it('counts from the cost at the last resume that granted more', () => {
    expect(taskLimitHit({ runs: runs(6, 4), costLimitBaseUsd: 6 }, limited)).toBeUndefined();
    expect(taskLimitHit({ runs: runs(6, 5.5), costLimitBaseUsd: 6 }, limited)).toMatchObject({ used: 5.5 });
  });

  it('grants a fresh allowance only to a task that reached it', () => {
    const over = EngineFixtures.task({ runs: runs(6) });
    const under = EngineFixtures.task({ runs: runs(4) });

    expect(withFreshAllowance(over, limited)).toEqual({ ...over, costLimitBaseUsd: 6 });
    expect(withFreshAllowance(under, limited)).toBe(under);
    expect(withFreshAllowance(over, workflow(undefined))).toBe(over);
  });
});

describe('runBudgetUsd', () => {
  const both = workflow({ run: { maxCostUsd: 4 }, task: { maxCostUsd: 5 } });

  it.each([
    { name: 'the run limit while the task has more left', limits: both, spent: 0.5, budget: 4 },
    { name: 'what the task has left when that is less', limits: both, spent: 3, budget: 2 },
    { name: 'at least one cent', limits: both, spent: 5, budget: 0.01 },
    { name: 'nothing without a cost limit', limits: workflow({ run: { maxMinutes: 5 } }), spent: 3, budget: undefined },
  ])('is $name', ({ limits, spent, budget }) => {
    expect(runBudgetUsd({ runs: runs(spent) }, limits, 'plan')).toBe(budget);
  });

  it('leaves the task limit out for a run outside the stages of the workflow', () => {
    expect(runBudgetUsd({ runs: runs(3) }, both, 'brief')).toBe(4);
  });
});

describe('costLimitHit', () => {
  const both = workflow({ run: { maxCostUsd: 4 }, task: { maxCostUsd: 5 } });

  it('names the task limit when the run reached both', () => {
    const run = { stage: 'plan', costUsd: 6, budgetUsd: 4, budgetReached: false };

    expect(costLimitHit({ runs: runs(6) }, both, run)).toMatchObject({ scope: 'task', used: 6 });
  });

  it('names the run limit a run reached by its cost', () => {
    const run = { stage: 'plan', costUsd: 4, budgetUsd: 4, budgetReached: false };

    expect(costLimitHit({ runs: runs(4) }, both, run)).toMatchObject({ scope: 'run', limit: 4, used: 4 });
  });

  it('is undefined for a run below its limits', () => {
    const run = { stage: 'plan', costUsd: 3, budgetUsd: 4, budgetReached: false };

    expect(costLimitHit({ runs: runs(3) }, both, run)).toBeUndefined();
  });

  it.each([
    { scope: 'run', budgetUsd: 4, limit: 4 },
    { scope: 'task', budgetUsd: 2, limit: 5 },
  ])('names the $scope limit that set the budget of a run whose cost is unknown', ({ scope, budgetUsd, limit }) => {
    const run = { stage: 'plan', costUsd: undefined, budgetUsd, budgetReached: true };

    expect(costLimitHit({ runs: runs(3, undefined) }, both, run)).toEqual({
      scope,
      key: 'maxCostUsd',
      limit,
      used: undefined,
    });
  });
});

describe('the text of a limit', () => {
  it('gives the limit and what was used', () => {
    expect(limitText({ scope: 'run', key: 'maxMinutes', limit: 60, used: 60.24 })).toBe(
      'reached the run limit maxMinutes: 60 (used 60.2 minutes)'
    );

    expect(limitText({ scope: 'task', key: 'maxCostUsd', limit: 50, used: 51.2 })).toBe(
      'reached the task limit maxCostUsd: $50.00 (used $51.20)'
    );

    expect(limitText({ scope: 'run', key: 'maxCostUsd', limit: 10, used: undefined })).toBe(
      'reached the run limit maxCostUsd: $10.00 (cost of the last run unknown)'
    );
  });

  it('says what a resume does', () => {
    const at = { taskId: 'T-001', stage: 'plan' };

    expect(limitNote({ scope: 'run', key: 'maxCostUsd', limit: 10, used: 11 }, at)).toBe(
      'plan reached the run limit maxCostUsd: $10.00 (used $11.00); fac resume T-001 runs the stage again'
    );

    expect(limitNote({ scope: 'task', key: 'maxCostUsd', limit: 50, used: 51 }, at)).toMatch(
      /runs the stage again and allows as much again$/
    );
  });
});

describe('RunClock', () => {
  it('stops the run once the time is up and remembers the time used', () => {
    const env = new SettableClockEnv(minutesLater(0));
    const clock = new RunClock(env, 60);

    env.setNow(minutesLater(59));
    expect(clock.control('pause')).toBe('pause');
    expect(clock.hit()).toBeUndefined();

    env.setNow(minutesLater(61));
    expect(clock.control('pause')).toBe('stop');
    expect(clock.hit()).toEqual({ scope: 'run', key: 'maxMinutes', limit: 60, used: 61 });
  });

  it('does not count a stop by a person as a hit', () => {
    const env = new SettableClockEnv(minutesLater(0));
    const clock = new RunClock(env, 60);

    env.setNow(minutesLater(61));

    expect(clock.control('stop')).toBe('stop');
    expect(clock.hit()).toBeUndefined();
  });

  it('never stops a run without a limit', () => {
    const env = new SettableClockEnv(minutesLater(0));
    const clock = new RunClock(env, undefined);

    env.setNow(minutesLater(10_000));

    expect(clock.control('continue')).toBe('continue');
  });
});
