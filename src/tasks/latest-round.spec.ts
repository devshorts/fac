import { describe, expect, it } from 'vitest';

import type { RunRecord } from './task-state.js';

import { EngineFixtures, FIXTURE_NOW } from '../testing/engine-fixtures.js';
import { latestRound, latestRuns, nextRound } from './latest-round.js';

function run(runId: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return EngineFixtures.run({ stage: 'taste', startedAt: FIXTURE_NOW, runId, ...overrides });
}

function tasting(persona: string, round: number, overrides: Partial<RunRecord> = {}): RunRecord {
  return run(`${persona}-${round}`, { persona, round, ...overrides });
}

const setup = run('setup', { kind: 'setup' });
const beforeGate = run('before-gate', { kind: 'before-gate' });
const skipped = run('skipped', { kind: 'skipped', logPath: undefined });

describe('latestRound', () => {
  it.each<{ name: string; runs: RunRecord[]; expected: string[] }>([
    { name: 'a stage that never ran', runs: [run('other', { stage: 'cook' })], expected: [] },
    { name: 'a stage that was skipped last', runs: [tasting('salt', 1), skipped], expected: [] },
    {
      name: 'a run without a round, which stands alone',
      runs: [run('a', { persona: 'chef' }), run('b', { persona: 'chef' })],
      expected: ['b'],
    },
    {
      name: 'every persona of the highest round only',
      runs: [tasting('salt', 1), tasting('heat', 1), tasting('sour', 1), tasting('salt', 2), tasting('heat', 2)],
      expected: ['salt-2', 'heat-2'],
    },
    {
      name: 'a setup run after the round and runs of other stages, which do not count',
      runs: [tasting('salt', 1), run('plate', { stage: 'plate', kind: 'command' }), tasting('heat', 1), setup],
      expected: ['salt-1', 'heat-1'],
    },
    {
      name: 'a before-gate run after the round, which does not count',
      runs: [tasting('salt', 1), tasting('heat', 1), beforeGate],
      expected: ['salt-1', 'heat-1'],
    },
    {
      name: 'a second run of one persona, which takes the place of its first',
      runs: [tasting('salt', 1), tasting('salt', 1, { runId: 'salt-late' }), tasting('heat', 1)],
      expected: ['salt-late', 'heat-1'],
    },
    {
      name: 'runs of one persona with different scopes, which stay apart',
      runs: [
        tasting('salt', 1),
        tasting('salt', 1, { runId: 'salt-a', scope: 'a/b' }),
        tasting('salt', 1, { runId: 'salt-c', scope: 'c' }),
      ],
      expected: ['salt-1', 'salt-a', 'salt-c'],
    },
  ])('handles $name', ({ runs, expected }) => {
    expect(latestRound(runs, 'taste').map(({ runId }) => runId)).toEqual(expected);
  });
});

describe('latestRuns', () => {
  const plated = run('plate', { stage: 'plate', kind: 'command' });

  it.each<{ name: string; runs: RunRecord[]; expected: string[] }>([
    { name: 'no runs', runs: [], expected: [] },
    { name: 'a command after a round', runs: [tasting('salt', 1), tasting('heat', 1), plated], expected: ['plate'] },
    { name: 'a skipped stage after a round', runs: [tasting('salt', 1), skipped], expected: ['skipped'] },
    { name: 'a setup run after a round', runs: [tasting('salt', 1), setup], expected: ['setup'] },
    {
      name: 'a before-gate run after a round, which does not count',
      runs: [tasting('salt', 1), tasting('heat', 1), beforeGate],
      expected: ['salt-1', 'heat-1'],
    },
    {
      name: 'a round of several personas',
      runs: [tasting('salt', 1), tasting('salt', 2), tasting('heat', 2), tasting('sour', 2)],
      expected: ['salt-2', 'heat-2', 'sour-2'],
    },
    {
      name: 'a late run of an earlier round after a command',
      runs: [tasting('salt', 1), tasting('heat', 1), plated, tasting('salt', 1, { runId: 'salt-late' })],
      expected: ['salt-late', 'heat-1'],
    },
  ])('handles $name', ({ runs, expected }) => {
    expect(latestRuns(runs).map(({ runId }) => runId)).toEqual(expected);
  });
});

describe('nextRound', () => {
  it.each<{ name: string; runs: RunRecord[]; expected: number }>([
    { name: 'no runs', runs: [], expected: 1 },
    { name: 'runs without a round', runs: [run('a')], expected: 1 },
    { name: 'a round of another stage', runs: [tasting('salt', 4, { stage: 'cook' })], expected: 1 },
    { name: 'two rounds', runs: [tasting('salt', 2), tasting('salt', 1), run('a')], expected: 3 },
  ])('is $expected after $name', ({ runs, expected }) => {
    expect(nextRound(runs, 'taste')).toBe(expected);
  });
});
