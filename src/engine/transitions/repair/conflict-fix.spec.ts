import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../../../testing/engine-fixtures.js';
import { conflictSkipReason, remainingConflictFix, startConflictFix } from './conflict-fix.js';

const persona = (name: string) => ({ name, description: name, persona: name });
const command = (name: string) => ({ name, description: name, run: 'true' });

const workflow = EngineFixtures.workflow({
  stages: [
    persona('build'),
    persona('structure'),
    persona('review'),
    command('lint'),
    persona('audit'),
    command('pr'),
    command('merge'),
  ],
});

describe('startConflictFix', () => {
  it('lists the stages between onFail and the conflict stage', () => {
    const reviewsThenPr = EngineFixtures.workflow({
      stages: [persona('build'), persona('structure'), persona('review'), command('pr')],
    });

    expect(startConflictFix(reviewsThenPr, { onFail: 'build', conflictStage: 'pr' })).toEqual({
      stage: 'pr',
      skips: ['structure', 'review'],
    });
  });

  it('skips every persona stage up to the conflict stage and runs the command stages between', () => {
    expect(startConflictFix(workflow, { onFail: 'build', conflictStage: 'merge' })).toEqual({
      stage: 'merge',
      skips: ['structure', 'review', 'audit'],
    });
  });

  it('runs a hook stage between, since its steps may have to pass before the conflict stage', () => {
    const hooked = EngineFixtures.workflow({
      stages: [persona('build'), { name: 'checkpoint', description: 'Steps', hook: true }, command('pr')],
    });

    expect(startConflictFix(hooked, { onFail: 'build', conflictStage: 'pr' })).toBeUndefined();
  });

  it.each([
    { name: 'onFail comes directly before the conflict stage', onFail: 'audit', conflictStage: 'pr' },
    { name: 'only command stages lie between', onFail: 'audit', conflictStage: 'merge' },
  ])('is undefined when $name', ({ onFail, conflictStage }) => {
    expect(startConflictFix(workflow, { onFail, conflictStage })).toBeUndefined();
  });
});

describe('remainingConflictFix', () => {
  const fix = { stage: 'pr', skips: ['structure', 'review'] };

  it.each([
    { name: 'keeps the fix on a listed stage', current: fix, nextStage: 'review', expected: fix },
    { name: 'ends the fix on the conflict stage', current: fix, nextStage: 'pr', expected: undefined },
    { name: 'is undefined without a fix', current: undefined, nextStage: 'review', expected: undefined },
  ])('$name', ({ current, nextStage, expected }) => {
    expect(remainingConflictFix(current, nextStage, workflow)).toEqual(expected);
  });
});

describe('startConflictFix with a human gate', () => {
  it('keeps a stage a person approves at', () => {
    const gated = EngineFixtures.workflow({
      stages: [persona('build'), persona('review'), { ...persona('ci'), gate: 'human' as const }, command('merge')],
    });

    expect(startConflictFix(gated, { onFail: 'build', conflictStage: 'merge' })).toEqual({
      stage: 'merge',
      skips: ['review'],
    });
  });
});

describe('startConflictFix with runsAfterConflict', () => {
  it('keeps a stage that asks to run after a conflict fix', () => {
    const rerun = EngineFixtures.workflow({
      stages: [persona('build'), persona('review'), { ...persona('ci'), runsAfterConflict: true }, command('merge')],
    });

    expect(startConflictFix(rerun, { onFail: 'build', conflictStage: 'merge' })).toEqual({
      stage: 'merge',
      skips: ['review'],
    });
  });
});

describe('remainingConflictFix through command stages', () => {
  const fix = { stage: 'merge', skips: ['structure', 'review', 'audit'] };

  it.each([
    { name: 'keeps the fix through a command stage before the conflict stage', nextStage: 'pr', expected: fix },
    { name: 'keeps the fix on a later skipped stage', nextStage: 'audit', expected: fix },
    { name: 'ends the fix on the conflict stage', nextStage: 'merge', expected: undefined },
    { name: 'ends the fix on a stage after the conflict stage', nextStage: 'merge', expected: undefined },
  ])('$name', ({ nextStage, expected }) => {
    expect(remainingConflictFix(fix, nextStage, workflow)).toEqual(expected);
  });
});

describe('conflictSkipReason', () => {
  const fix = { stage: 'merge', skips: ['review'] };

  it('names the rebase conflict and the stage that hit it', () => {
    expect(conflictSkipReason(fix, 'review')).toBe('rebase conflict at "merge": only the conflict fix is new');
  });

  it('is undefined for an unlisted stage or without a fix', () => {
    expect(conflictSkipReason(fix, 'pr')).toBeUndefined();
    expect(conflictSkipReason(undefined, 'review')).toBeUndefined();
  });
});
