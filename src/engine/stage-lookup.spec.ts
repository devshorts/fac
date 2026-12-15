import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { FactoryError } from './errors.js';
import { findStage, nextStage, requireStage } from './stage-lookup.js';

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

describe('requireStage', () => {
  it('returns a known stage', () => {
    expect(requireStage(workflow, 'review').gate).toBe('human');
  });

  it('throws a FactoryError for an unknown stage', () => {
    expect(() => requireStage(workflow, 'ghost')).toThrow(FactoryError);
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
    expect(() => nextStage(workflow, 'ghost')).toThrow(FactoryError);
  });
});
