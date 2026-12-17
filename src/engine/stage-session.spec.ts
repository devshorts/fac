import { describe, expect, it } from 'vitest';

import type { RunRecord } from '../tasks/task-state.js';

import { hasCurrentStageSession, stageSessions } from './stage-session.js';

function run(patch: Partial<RunRecord>): RunRecord {
  return {
    runId: 'run',
    stage: 'taste',
    kind: 'persona',
    persona: 'salt',
    startedAt: '2026-01-01T00:00:00.000Z',
    logPath: 'runs/run.jsonl',
    ...patch,
  };
}

describe('stageSessions', () => {
  it('gives the newest session of each persona in the latest round, in round order', () => {
    const runs = [
      run({ persona: 'sour', round: 1, sessionId: 'old-sour' }),
      run({ persona: 'salt', round: 2, sessionId: 'gone' }),
      run({ persona: 'heat', round: 2, sessionId: 'heat' }),
      run({ persona: 'salt', round: 2, sessionId: 'salt' }),
    ];

    expect(stageSessions(runs, 'taste')).toEqual([
      { persona: 'salt', sessionId: 'salt', round: 2 },
      { persona: 'heat', sessionId: 'heat', round: 2 },
    ]);
  });

  it('falls back to an older session for a stage with one persona', () => {
    const runs = [run({ sessionId: 'first' }), run({})];

    expect(stageSessions(runs, 'taste')).toEqual([{ persona: 'salt', sessionId: 'first', round: undefined }]);
    expect(hasCurrentStageSession({ runs, stage: 'taste' })).toBe(true);
  });

  it('gives none of an earlier round when the latest has no session', () => {
    const runs = [run({ round: 1, sessionId: 'first' }), run({ round: 2 }), run({ persona: 'heat', round: 2 })];

    expect(stageSessions(runs, 'taste')).toEqual([]);
    expect(hasCurrentStageSession({ runs, stage: 'taste' })).toBe(false);
  });

  it('gives none for a stage that never ran', () => {
    expect(stageSessions([run({ sessionId: 'salt' })], 'cook')).toEqual([]);
  });
});
