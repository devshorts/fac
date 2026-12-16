import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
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

  it('stops at the first command stage, so a review after it still runs', () => {
    expect(startConflictFix(workflow, { onFail: 'build', conflictStage: 'merge' })).toEqual({
      stage: 'merge',
      skips: ['structure', 'review'],
    });
  });

  it.each([
    { name: 'onFail comes directly before the conflict stage', onFail: 'audit', conflictStage: 'pr' },
    { name: 'a command stage directly follows onFail', onFail: 'review', conflictStage: 'pr' },
  ])('is undefined when $name', ({ onFail, conflictStage }) => {
    expect(startConflictFix(workflow, { onFail, conflictStage })).toBeUndefined();
  });
});

describe('remainingConflictFix', () => {
  const fix = { stage: 'pr', skips: ['structure', 'review'] };

  it.each([
    { name: 'keeps the fix on a listed stage', current: fix, nextStage: 'review', expected: fix },
    { name: 'ends the fix on any other stage', current: fix, nextStage: 'pr', expected: undefined },
    { name: 'is undefined without a fix', current: undefined, nextStage: 'review', expected: undefined },
  ])('$name', ({ current, nextStage, expected }) => {
    expect(remainingConflictFix(current, nextStage)).toEqual(expected);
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
