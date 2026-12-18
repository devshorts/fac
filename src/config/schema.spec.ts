import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { brainstormStopIndex, isHookStage, WorkflowSchema } from './schema.js';

const fetch = { name: 'fetch', description: 'Fetch', run: 'true' };
const plan = { name: 'plan', description: 'Plan', persona: 'planner' };
const review = { name: 'review', description: 'Review', personas: [{ persona: 'critic' }], brainstormStop: true };

describe('brainstormStopIndex', () => {
  it.each([
    { name: 'the stage that declares it', stages: [fetch, plan, review], index: 2 },
    { name: 'the first stage that runs a persona', stages: [fetch, plan, { ...plan, name: 'build' }], index: 1 },
    { name: 'the first stage when none runs a persona', stages: [fetch, { ...fetch, name: 'ship' }], index: 0 },
  ])('is $name', ({ stages, index }) => {
    expect(brainstormStopIndex(EngineFixtures.workflow({ stages }))).toBe(index);
  });
});

describe('a hook stage', () => {
  it('parses with its onFail and is told apart from the other kinds', () => {
    const hook = { name: 'checkpoint', description: 'Scope steps', hook: true, onFail: 'plan' };

    const workflow = WorkflowSchema.parse({ stages: [plan, hook] });

    expect(workflow.stages[1]).toMatchObject({ name: 'checkpoint', onFail: 'plan', maxLoops: 2 });
    expect(workflow.stages.map(isHookStage)).toEqual([false, true]);
  });
});
