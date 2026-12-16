import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../testing/shipped-config.js';

describe('shipped plan-critic persona', () => {
  it('ships the settings the default workflow depends on', () => {
    expect(ShippedConfig.load().personas.get('plan-critic')).toMatchObject({
      runner: 'agy',
      model: 'gemini-4-hydrogen-high',
      captureTo: 'plan-review.md',
    });
  });

  it('ships the findings signal that the synthesize stage waits for', () => {
    expect(ShippedConfig.load().personas.get('plan-critic')?.prompt).toContain('FINDINGS: YES');
  });

  it('keeps to part 1 of a split task', () => {
    const prompt = ShippedConfig.load().personas.get('plan-critic')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('When plan.md has a Parts section');
  });
});
