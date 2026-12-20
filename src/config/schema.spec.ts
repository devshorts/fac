import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { brainstormStopIndex, isHookStage, runsNoPersonas, WorkflowSchema } from './schema.js';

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

describe('runsNoPersonas', () => {
  it('holds for command, hook and action stages only', () => {
    const hook = { name: 'checkpoint', description: 'Scope steps', hook: true };
    const cleanup = { name: 'cleanup', description: 'Clean up', action: 'cleanup' };
    const workflow = EngineFixtures.workflow({ stages: [fetch, plan, review, hook, cleanup] });

    expect(workflow.stages.map(runsNoPersonas)).toEqual([true, false, false, true, true]);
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

describe('perScope', () => {
  const entry = { persona: 'critic', perScope: { writes: ['review.md'] } };

  it('parses on a stage with gate: auto', () => {
    const workflow = WorkflowSchema.parse({ stages: [{ ...review, personas: [entry] }] });

    expect(workflow.stages[0]).toMatchObject({ personas: [entry] });
  });

  it('is rejected on a stage whose gate is not auto', () => {
    const result = WorkflowSchema.safeParse({ stages: [{ ...review, gate: 'human', personas: [entry] }] });

    expect(result.error?.issues).toMatchObject([
      { path: ['stages', 0, 'personas', 0, 'perScope'], message: 'perScope needs gate: auto' },
    ]);
  });
});
