import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { FactoryError } from '../errors.js';
import {
  declaredGateNote,
  findStage,
  flagsReadFrom,
  missingStageMessage,
  nextStage,
  requireStage,
  stageIndex,
} from './stage-lookup.js';

const workflow = EngineFixtures.standardWorkflow();

describe('findStage', () => {
  it.each([
    ['plan', 'plan'],
    ['cleanup', 'cleanup'],
    ['ghost', undefined],
  ])('%s -> %s', (name, expected) => {
    expect(findStage(workflow, name)?.name).toBe(expected);
  });
});

describe('stageIndex', () => {
  it.each([
    ['plan', 0],
    ['cleanup', workflow.stages.length - 1],
    ['ghost', -1],
  ])('%s -> %s', (name, expected) => {
    expect(stageIndex(workflow, name)).toBe(expected);
  });
});

describe('missingStageMessage', () => {
  it('names the stage and points at factory.yaml', () => {
    expect(missingStageMessage('ghost')).toBe('Stage "ghost" is not in the workflow; check .factory/factory.yaml');
  });
});

describe('requireStage', () => {
  it('returns a known stage', () => {
    expect(requireStage(workflow, 'review').gate).toBe('human');
  });

  it('throws a FactoryError for an unknown stage', () => {
    expect(() => requireStage(workflow, 'ghost')).toThrow(new FactoryError(missingStageMessage('ghost')));
  });
});

describe('nextStage', () => {
  it.each([
    ['plan', 'synth'],
    ['pr', 'cleanup'],
    ['cleanup', undefined],
  ])('%s -> %s', (name, expected) => {
    expect(nextStage(workflow, name)?.name).toBe(expected);
  });

  it('throws a FactoryError for an unknown stage', () => {
    expect(() => nextStage(workflow, 'ghost')).toThrow(new FactoryError(missingStageMessage('ghost')));
  });
});

describe('flagsReadFrom', () => {
  const sized = EngineFixtures.workflow({
    stages: [
      { name: 'critique', description: 'Critique', persona: 'critic' },
      {
        name: 'fold',
        description: 'Fold',
        persona: 'synthesizer',
        skipUnless: { stage: 'critique', signal: 'FINDINGS' },
      },
      {
        name: 'again',
        description: 'Again',
        persona: 'synthesizer',
        skipUnless: { stage: 'critique', signal: 'FINDINGS' },
      },
      { name: 'risky', description: 'Risky', run: 'true', skipUnless: { stage: 'critique', signal: 'RISK' } },
    ],
  });

  it('lists each signal later stages read from a stage once', () => {
    expect(flagsReadFrom(sized, 'critique')).toEqual(['FINDINGS', 'RISK']);
  });

  it('is empty for a stage no skipUnless names', () => {
    expect(flagsReadFrom(sized, 'fold')).toEqual([]);
  });
});

describe('declaredGateNote', () => {
  const noted = EngineFixtures.workflow({
    stages: [
      { name: 'ci', description: 'CI', persona: 'ci-shepherd', gate: 'human', gateNote: 'Merges.' },
      { name: 'merge', description: 'Merge', run: 'true', gate: 'human' },
    ],
  });

  it('returns the task note at a stage that declares a gateNote', () => {
    const task = EngineFixtures.task({ stage: 'ci', status: 'awaiting_gate', note: 'Merges PR #3.' });

    expect(declaredGateNote(noted, task)).toBe('Merges PR #3.');
  });

  it('returns the task note at a stage without gateNote when fac holds the gate', () => {
    const task = EngineFixtures.task({
      stage: 'merge',
      status: 'awaiting_gate',
      note: 'Approve. Over the cap.',
      gateHeldByFac: true,
    });

    expect(declaredGateNote(noted, task)).toBe('Approve. Over the cap.');
  });

  it('returns the task note at a stage without gateNote when the beforeGate command failed', () => {
    const task = EngineFixtures.task({
      stage: 'merge',
      status: 'awaiting_gate',
      note: 'Approve. No login.',
      beforeGateFailed: true,
    });

    expect(declaredGateNote(noted, task)).toBe('Approve. No login.');
  });

  it.each([
    ['a stage without gateNote', EngineFixtures.task({ stage: 'merge', status: 'awaiting_gate', note: 'Approve' })],
    ['a task that is not at its gate', EngineFixtures.task({ stage: 'ci', status: 'blocked', note: 'failed' })],
  ])('is undefined for %s', (_name, task) => {
    expect(declaredGateNote(noted, task)).toBeUndefined();
  });
});
