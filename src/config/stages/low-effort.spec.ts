import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { launchModel, lowEffortWarnings } from './low-effort.js';

const { persona } = EngineFixtures;

describe('launchModel', () => {
  const builder = persona({ model: 'opus', lowEffort: { model: 'sonnet', effort: 'low' } });

  it("is the persona's own model without low effort", () => {
    expect(launchModel(builder, false)).toEqual({ model: 'opus' });
  });

  it('takes the model and effort of lowEffort', () => {
    expect(launchModel(builder, true)).toEqual({ model: 'sonnet', effort: 'low' });
  });

  it("keeps the persona's own model when lowEffort sets only effort", () => {
    expect(launchModel(persona({ model: 'opus', lowEffort: { effort: 'low' } }), true)).toEqual({
      model: 'opus',
      effort: 'low',
    });
  });

  it("is the persona's own model when it has no lowEffort block", () => {
    expect(launchModel(persona({ model: 'opus' }), true)).toEqual({ model: 'opus' });
  });

  it('drops the effort for a runner without an effort flag', () => {
    const critic = persona({ runner: 'agy', lowEffort: { model: 'gemini-flash', effort: 'low' } });

    expect(launchModel(critic, true)).toEqual({ model: 'gemini-flash' });
  });
});

describe('lowEffortWarnings', () => {
  it('names each persona whose runner has no effort flag', () => {
    const personas = EngineFixtures.personasByName([
      { name: 'builder', description: 'Builds', prompt: 'Build.', lowEffort: { effort: 'low' } },
      { name: 'critic', description: 'Criticizes', prompt: 'Judge.', runner: 'agy', lowEffort: { effort: 'low' } },
      { name: 'namer', description: 'Names', prompt: 'Name.', runner: 'agy', lowEffort: { model: 'gemini-flash' } },
    ]);

    expect(lowEffortWarnings(personas)).toEqual([
      'warning: persona "critic": lowEffort.effort is ignored because agy has no effort flag',
    ]);
  });
});
