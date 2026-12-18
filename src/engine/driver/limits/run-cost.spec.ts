import { describe, expect, it } from 'vitest';

import type { RunRecord } from '../../../tasks/task-state.js';

import { EngineFixtures } from '../../../testing/engine-fixtures.js';
import { runCostUsd } from './run-cost.js';

const START = '2026-01-01T00:00:00.000Z';

function sessionRun(runId: string, costUsd?: number): RunRecord {
  return EngineFixtures.run({
    runId,
    stage: 'build',
    startedAt: START,
    sessionId: 'sess-1',
    ...(costUsd === undefined ? {} : { costUsd }),
  });
}

describe('runCostUsd', () => {
  it('new session: the session cost itself', () => {
    const runs = [sessionRun('a')];

    expect(runCostUsd({ sessionCostUsd: 0.53, resumedSessionId: undefined, runId: 'a', runs })).toBe(0.53);
  });

  it('resumed session: the increase over the earlier run', () => {
    const runs = [sessionRun('a', 0.53), sessionRun('b')];

    expect(runCostUsd({ sessionCostUsd: 0.71, resumedSessionId: 'sess-1', runId: 'b', runs })).toBeCloseTo(0.18);
  });

  it('resumed twice: the increase over every earlier run of the session', () => {
    const runs = [sessionRun('a', 0.53), sessionRun('b', 0.18), sessionRun('c')];

    expect(runCostUsd({ sessionCostUsd: 1.0, resumedSessionId: 'sess-1', runId: 'c', runs })).toBeCloseTo(0.29);
  });

  it('unknown baseline: undefined when an earlier run of the session has no cost', () => {
    const runs = [sessionRun('a'), sessionRun('b')];

    expect(runCostUsd({ sessionCostUsd: 0.71, resumedSessionId: 'sess-1', runId: 'b', runs })).toBeUndefined();
  });

  it('no cost reported: undefined', () => {
    const runs = [sessionRun('a')];

    expect(runCostUsd({ sessionCostUsd: undefined, resumedSessionId: undefined, runId: 'a', runs })).toBeUndefined();
  });

  it('clamps at 0 when the session cost is below the baseline', () => {
    const runs = [sessionRun('a', 0.9), sessionRun('b')];

    expect(runCostUsd({ sessionCostUsd: 0.5, resumedSessionId: 'sess-1', runId: 'b', runs })).toBe(0);
  });

  it('ignores runs of other sessions', () => {
    const other = EngineFixtures.run({ runId: 'x', stage: 'plan', startedAt: START, sessionId: 'sess-2' });
    const runs = [other, sessionRun('a', 0.5), sessionRun('b')];

    expect(runCostUsd({ sessionCostUsd: 0.75, resumedSessionId: 'sess-1', runId: 'b', runs })).toBeCloseTo(0.25);
  });
});
