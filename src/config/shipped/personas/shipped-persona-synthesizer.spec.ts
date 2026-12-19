import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../../../testing/shipped-config.js';

describe('shipped synthesizer persona', () => {
  it('ships the settings the default workflow depends on', () => {
    expect(ShippedConfig.load().personas.get('synthesizer')?.writes).toEqual(['plan.md', 'questions.md']);
  });

  it('ships gate-question instructions', () => {
    expect(ShippedConfig.load().personas.get('synthesizer')?.prompt).toContain('gate.json');
  });

  it('runs on sonnet', () => {
    expect(ShippedConfig.load().personas.get('synthesizer')?.model).toBe('sonnet');
  });
});
