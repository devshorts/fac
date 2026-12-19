import { describe, expect, it } from 'vitest';

import { PersonaSchema } from '../schema.js';
import { personaForStage } from './stage-persona.js';

const PERSONAS = new Map([
  [
    'onboarder',
    PersonaSchema.parse({
      name: 'onboarder',
      description: 'Onboards',
      prompt: 'You onboard.',
      reads: ['brief.md'],
      writes: ['a.md'],
    }),
  ],
]);

describe('personaForStage', () => {
  it('keeps the persona lists when the stage sets none', () => {
    expect(personaForStage(PERSONAS, { persona: 'onboarder' })).toMatchObject({
      reads: ['brief.md'],
      writes: ['a.md'],
    });
  });

  it('replaces reads and writes with the stage lists', () => {
    const persona = personaForStage(PERSONAS, { persona: 'onboarder', reads: [], writes: ['scan.md'] });

    expect(persona).toMatchObject({ name: 'onboarder', reads: [], writes: ['scan.md'] });
  });

  it('returns undefined for a persona that is not loaded', () => {
    expect(personaForStage(PERSONAS, { persona: 'nobody' })).toBeUndefined();
  });
});
