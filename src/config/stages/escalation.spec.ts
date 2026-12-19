import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { EscalationSchema } from '../schema.js';
import { escalationLabel, escalationStep, lastEscalation } from './escalation.js';

const STEPS = EscalationSchema.parse([
  { after: 1, runner: 'claude', model: 'sonnet' },
  { after: 3, model: 'opus', effort: 'high' },
]);

describe('escalationStep', () => {
  it.each([
    { failures: 0, model: undefined },
    { failures: 1, model: 'sonnet' },
    { failures: 2, model: 'sonnet' },
    { failures: 3, model: 'opus' },
    { failures: 9, model: 'opus' },
  ])('after $failures failures is $model', ({ failures, model }) => {
    expect(escalationStep(STEPS, failures)?.model).toBe(model);
  });

  it('is undefined without steps', () => {
    expect(escalationStep(undefined, 5)).toBeUndefined();
  });
});

describe('lastEscalation', () => {
  it('is the highest count any persona of the stage escalates at, and 0 without steps', () => {
    const { stages } = EngineFixtures.workflow({
      stages: [
        { name: 'plain', description: 'Plain', persona: 'a' },
        {
          name: 'group',
          description: 'Group',
          personas: [
            { persona: 'a', escalate: [{ after: 2, model: 'opus' }] },
            { persona: 'b', escalate: STEPS },
          ],
        },
      ],
    });

    expect(stages.map(lastEscalation)).toEqual([0, 3]);
  });
});

describe('escalationLabel', () => {
  it('lists each step as its count, runner, model and effort', () => {
    expect(escalationLabel(STEPS)).toBe('1: claude sonnet, 3: opus (high)');
  });
});

describe('EscalationSchema', () => {
  it.each([
    { name: 'no steps', steps: [] },
    { name: 'a step that changes nothing', steps: [{ after: 1 }] },
    { name: 'a zero count', steps: [{ after: 0, model: 'opus' }] },
    {
      name: 'a repeated count',
      steps: [
        { after: 1, model: 'sonnet' },
        { after: 1, model: 'opus' },
      ],
    },
    {
      name: 'a lower count after a higher one',
      steps: [
        { after: 2, model: 'sonnet' },
        { after: 1, model: 'opus' },
      ],
    },
  ])('rejects $name', ({ steps }) => {
    expect(EscalationSchema.safeParse(steps).success).toBe(false);
  });
});
