import { describe, expect, it } from 'vitest';

import { agentSessionName, latestAgentSession } from './agent-session.js';
import type { RunRecord } from './task-state.js';

function run(overrides: Partial<RunRecord>): RunRecord {
  return { runId: 'r', stage: 'plan', kind: 'persona', startedAt: '2026-01-01T00:00:00.000Z', ...overrides };
}

describe('agentSessionName', () => {
  it('names a session after its task, stage and persona', () => {
    expect(agentSessionName({ taskId: 'T-011', stage: 'synthesize', persona: 'synthesizer' })).toBe(
      'fac T-011 synthesize (synthesizer)',
    );
  });
});

describe('latestAgentSession', () => {
  it('returns the latest run with a session, skipping later command and skipped runs', () => {
    const runs = [
      run({ runId: 'r1', stage: 'plan', persona: 'planner', runner: 'claude', sessionId: 's-1' }),
      run({ runId: 'r2', stage: 'build', persona: 'builder', runner: 'agy', sessionId: 's-2' }),
      run({ runId: 'r3', stage: 'check', kind: 'command' }),
      run({ runId: 'r4', stage: 'review', kind: 'skipped', skipReason: 'size small is not in [large]' }),
    ];

    expect(latestAgentSession({ id: 'T-007', runs })).toEqual({
      id: 's-2',
      name: 'fac T-007 build (builder)',
      runner: 'agy',
    });
  });

  it('returns undefined when no run has a session', () => {
    const runs = [run({ persona: 'planner', runner: 'claude' }), run({ kind: 'command' })];

    expect(latestAgentSession({ id: 'T-007', runs })).toBeUndefined();
  });
});
