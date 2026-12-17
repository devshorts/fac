import { describe, expect, it } from 'vitest';

import { type FixCause, type FixModel, fixModelOf } from '../config/schema.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import { fixesOnLowEffort, settleLowEffortFix, startLowEffortFix } from './low-effort-fix.js';
import { requireStage } from './stage-lookup.js';

type FixWith = FixModel | Partial<Record<FixCause, FixModel>>;

function workflowWith(fixWith?: FixWith) {
  return EngineFixtures.workflow({
    stages: [
      { name: 'build', description: 'Build', persona: 'builder', fixWith },
      { name: 'check', description: 'Check', run: 'true', onFail: 'build' },
    ],
  });
}

describe('fixModelOf', () => {
  it.each<{ fixWith: FixWith | undefined; conflict: FixModel; failure: FixModel }>([
    { fixWith: undefined, conflict: 'low-effort', failure: 'low-effort' },
    { fixWith: 'low-effort', conflict: 'low-effort', failure: 'low-effort' },
    { fixWith: 'default', conflict: 'default', failure: 'default' },
    { fixWith: {}, conflict: 'low-effort', failure: 'low-effort' },
    { fixWith: { failure: 'default' }, conflict: 'low-effort', failure: 'default' },
    { fixWith: { conflict: 'default' }, conflict: 'default', failure: 'low-effort' },
  ])('reads $fixWith', ({ fixWith, conflict, failure }) => {
    const build = requireStage(workflowWith(fixWith), 'build');

    expect({ conflict: fixModelOf(build, 'conflict'), failure: fixModelOf(build, 'failure') }).toEqual({
      conflict,
      failure,
    });
  });

  it.each<{ fixWith: FixWith | undefined; conflict: FixModel; failure: FixModel }>([
    { fixWith: undefined, conflict: 'low-effort', failure: 'low-effort' },
    { fixWith: 'default', conflict: 'default', failure: 'default' },
    { fixWith: { failure: 'default' }, conflict: 'low-effort', failure: 'default' },
  ])('reads $fixWith on a stage with a personas list', ({ fixWith, conflict, failure }) => {
    const workflow = EngineFixtures.workflow({
      stages: [{ name: 'review', description: 'Review', personas: [{ persona: 'reviewer' }], fixWith }],
    });

    const review = requireStage(workflow, 'review');

    expect({ conflict: fixModelOf(review, 'conflict'), failure: fixModelOf(review, 'failure') }).toEqual({
      conflict,
      failure,
    });
  });

  it('is default for a stage that runs no persona', () => {
    expect(fixModelOf(requireStage(workflowWith(), 'check'), 'conflict')).toBe('default');
  });
});

describe('low-effort fixes of a task', () => {
  const FIX = { target: 'build', cause: 'failure' } as const;

  it('gives a stage one low-effort fix, then none', () => {
    const first = startLowEffortFix(EngineFixtures.task(), workflowWith(), FIX);
    const second = startLowEffortFix(first, workflowWith(), FIX);

    expect(first.lowEffortFixes).toEqual({ build: 'active' });
    expect(second.lowEffortFixes).toEqual({ build: 'spent' });
    expect([first, second].map(task => fixesOnLowEffort(task, 'build'))).toEqual([true, false]);
  });

  it('leaves the task alone when the stage fixes on its default model', () => {
    const task = EngineFixtures.task();

    expect(startLowEffortFix(task, workflowWith('default'), FIX)).toBe(task);
    expect(fixesOnLowEffort(task, 'build')).toBe(false);
  });

  it('settles only the fix of the current stage', () => {
    const task = EngineFixtures.task({ stage: 'build', lowEffortFixes: { plan: 'active', build: 'active' } });

    expect(settleLowEffortFix(task).lowEffortFixes).toEqual({ plan: 'active', build: 'spent' });
  });

  it('returns a task without an active fix unchanged', () => {
    const task = EngineFixtures.task({ stage: 'build', lowEffortFixes: { build: 'spent' } });

    expect(settleLowEffortFix(task)).toBe(task);
  });
});
