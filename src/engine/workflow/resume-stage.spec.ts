import { describe, expect, it } from 'vitest';

import type { TaskSizing, TaskState } from '../../tasks/task-state.js';

import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { resumableStages, resumeFromProblem, stagesBetween } from './resume-stage.js';

const workflow = EngineFixtures.workflow({
  stages: [
    { name: 'build', description: 'Build', persona: 'builder' },
    { name: 'review', description: 'Review', persona: 'reviewer', sizes: ['large'] },
    { name: 'pr', description: 'Open PR', run: 'true', onFail: 'build', maxLoops: 1 },
    { name: 'ci', description: 'CI', persona: 'ci-shepherd' },
  ],
});

const SMALL: TaskSizing = { value: 'small', source: 'given' };

function task(overrides: Partial<TaskState> = {}): TaskState {
  return EngineFixtures.task({ stage: 'pr', status: 'blocked', ...overrides });
}

describe('resumeFromProblem', () => {
  it.each(['build', 'review', 'pr'])('accepts %s for an unsized task at pr', from => {
    expect(resumeFromProblem({ workflow, task: task(), from })).toBeUndefined();
  });

  it('names an unknown stage and the stages the task can resume from', () => {
    expect(resumeFromProblem({ workflow, task: task(), from: 'nope' })).toBe(
      'Stage "nope" is not in the workflow; T-001 can resume from: build, review, pr.'
    );
  });

  it('refuses a stage after the current one', () => {
    expect(resumeFromProblem({ workflow, task: task(), from: 'ci' })).toBe(
      'Stage "ci" comes after the current stage "pr"; --from only goes back.'
    );
  });

  it('refuses a stage the task size skips', () => {
    expect(resumeFromProblem({ workflow, task: task({ size: SMALL }), from: 'review' })).toBe(
      'Stage "review" does not run for T-001: size small is not in [large].'
    );
  });

  it('reports a current stage missing from the workflow before comparing order', () => {
    expect(resumeFromProblem({ workflow, task: task({ stage: 'ghost' }), from: 'build' })).toBe(
      'Stage "ghost" is not in the workflow; check .factory/factory.yaml'
    );
  });
});

describe('resumableStages', () => {
  it('lists the current and earlier stages in workflow order', () => {
    expect(resumableStages(workflow, task())).toEqual(['build', 'review', 'pr']);
  });

  it('leaves out stages the task size skips', () => {
    expect(resumableStages(workflow, task({ size: SMALL }))).toEqual(['build', 'pr']);
  });

  it('is empty when the current stage is not in the workflow', () => {
    expect(resumableStages(workflow, task({ stage: 'ghost' }))).toEqual([]);
  });
});

describe('stagesBetween', () => {
  it.each([
    { from: 'build', to: 'pr', expected: ['build', 'review', 'pr'] },
    { from: 'pr', to: 'pr', expected: ['pr'] },
    { from: 'ci', to: 'pr', expected: [] },
    { from: 'nope', to: 'pr', expected: [] },
    { from: 'build', to: 'ghost', expected: [] },
  ])('$from through $to is $expected', ({ from, to, expected }) => {
    expect(stagesBetween(workflow, { from, to })).toEqual(expected);
  });
});
