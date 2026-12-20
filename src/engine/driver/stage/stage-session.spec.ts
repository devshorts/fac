import { describe, expect, it } from 'vitest';

import type { RunRecord } from '../../../tasks/task-state.js';

import { hasCurrentStageSession, isSessionWarm, stageSessions, WARM_SESSION_MAX_AGE_MS } from './stage-session.js';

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

  it('keeps the sessions of one persona with different scopes apart', () => {
    const runs = [run({ round: 1, sessionId: 'root' }), run({ round: 1, scope: 'a/b', sessionId: 'scoped' })];

    expect(stageSessions(runs, 'taste')).toEqual([
      { persona: 'salt', sessionId: 'root', round: 1 },
      { persona: 'salt', scope: 'a/b', sessionId: 'scoped', round: 1 },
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

describe('isSessionWarm', () => {
  const NOW = '2026-01-01T00:10:00.000Z';

  it('is true when the run ended within the prompt cache TTL', () => {
    const now = new Date(NOW);

    expect(isSessionWarm('2026-01-01T00:05:00.000Z', now)).toBe(true);
    expect(isSessionWarm('2026-01-01T00:09:30.000Z', now)).toBe(true);
  });

  it('is false when the run ended past the prompt cache TTL, or has no valid endedAt', () => {
    const now = new Date(NOW);
    const expired = new Date(now.getTime() - WARM_SESSION_MAX_AGE_MS - 1).toISOString();

    expect(isSessionWarm(expired, now)).toBe(false);
    expect(isSessionWarm(undefined, now)).toBe(false);
    expect(isSessionWarm('not-a-date', now)).toBe(false);
  });
});
