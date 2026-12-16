import { describe, expect, it } from 'vitest';

import { requiredValue } from '../testing/required-value.js';
import { ShippedConfig } from '../testing/shipped-config.js';

describe('shipped builder persona', () => {
  it('ships the settings the default workflow depends on', () => {
    const persona = ShippedConfig.load().personas.get('builder');

    expect(persona).toMatchObject({ permissions: 'full' });
    expect(persona?.reads).toContain('structure.md');
  });

  it('tells the builder what to do when plan.md does not exist', () => {
    const prompt = ShippedConfig.load().personas.get('builder')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('When plan.md does not exist');
  });

  it('keeps to part 1 of a split task', () => {
    const prompt = ShippedConfig.load().personas.get('builder')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('When plan.md has a Parts section');
  });

  it('runs on the account default model', () => {
    const persona = requiredValue(ShippedConfig.load().personas.get('builder'), 'builder persona');

    expect(persona.model).toBeUndefined();
  });
});
