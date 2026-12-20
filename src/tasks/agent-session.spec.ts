import { describe, expect, it } from 'vitest';

import type { RunRecord } from './task-state.js';

import { agentSessionName, latestAgentSession, roundSessions } from './agent-session.js';

function run(overrides: Partial<RunRecord>): RunRecord {
  return { runId: 'r', stage: 'plan', kind: 'persona', startedAt: '2026-01-01T00:00:00.000Z', ...overrides };
}

describe('agentSessionName', () => {
  it('names a session after its task, stage and persona', () => {
    expect(agentSessionName({ taskId: 'T-011', stage: 'synthesize', persona: 'synthesizer' })).toBe(
      'fac T-011 synthesize (synthesizer)'
    );
  });

  it('names a scope run after its label', () => {
    expect(agentSessionName({ taskId: 'T-1', stage: 'review', persona: 'reviewer', scope: 'a/b' })).toBe(
      'fac T-1 review (reviewer for a/b)'
    );
  });
});

describe('latestAgentSession', () => {
  it('returns the latest run with a session, skipping later command and skipped runs', () => {
    const runs = [
      run({ runId: 'r1', stage: 'plan', persona: 'planner', runner: 'claude', sessionId: 's-1' }),
      run({ runId: 'r2', stage: 'build', persona: 'builder', runner: 'agy', model: 'm-2', sessionId: 's-2' }),
      run({ runId: 'r3', stage: 'check', kind: 'command' }),
      run({ runId: 'r4', stage: 'review', kind: 'skipped', skipReason: 'size small is not in [large]' }),
    ];

    expect(latestAgentSession({ id: 'T-007', runs })).toEqual({
      id: 's-2',
      name: 'fac T-007 build (builder)',
      runner: 'agy',
      model: 'm-2',
    });
  });

  it('returns undefined when no run has a session', () => {
    const runs = [run({ persona: 'planner', runner: 'claude' }), run({ kind: 'command' })];

    expect(latestAgentSession({ id: 'T-007', runs })).toBeUndefined();
  });
});

describe('roundSessions', () => {
  function tasting(persona: string, round: number, sessionId?: string): RunRecord {
    return run({ runId: `${persona}-${round}`, stage: 'taste', persona, round, runner: 'claude', sessionId });
  }

  const round = [tasting('salt', 1, 's-1'), tasting('salt', 2, 's-2'), tasting('heat', 2, 's-3')];

  it.each<{ name: string; runs: RunRecord[]; expected: string[] }>([
    { name: 'no runs', runs: [], expected: [] },
    { name: 'no run with a session', runs: [tasting('salt', 1)], expected: [] },
    { name: 'every session of the latest round', runs: round, expected: ['s-2', 's-3'] },
    {
      name: 'the round before a later command',
      runs: [...round, run({ stage: 'plate', kind: 'command' })],
      expected: ['s-2', 's-3'],
    },
    {
      name: 'a round in which one run has no session',
      runs: [tasting('salt', 1), tasting('heat', 1, 's-1')],
      expected: ['s-1'],
    },
  ])('lists $name', ({ runs, expected }) => {
    expect(roundSessions({ id: 'T-007', runs }).map(({ id }) => id)).toEqual(expected);
  });
});
