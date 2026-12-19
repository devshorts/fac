import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../../../testing/shipped-config.js';

describe('shipped intake persona', () => {
  it('ships the size marker and the rule for choosing between sizes', () => {
    const persona = ShippedConfig.load().personas.get('intake');
    const prompt = persona?.prompt.replace(/\s+/g, ' ');

    expect(persona?.prompt).toContain('SIZE: SMALL');
    expect(prompt).not.toContain('or UI work');
    expect(prompt).toContain('when unsure between two sizes, pick the smaller');
  });

  it('ships the change limit that decides the task size', () => {
    const prompt = ShippedConfig.load().personas.get('intake')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('about 600 lines of production code');
    expect(prompt).toContain('every changed file except specs and test fixtures');
  });

  it('marks a request past the limit large', () => {
    const prompt = ShippedConfig.load().personas.get('intake')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('A request that clearly passes the limit is large');
  });

  it('runs on sonnet', () => {
    expect(ShippedConfig.load().personas.get('intake')?.model).toBe('sonnet');
  });

  it('reads the README only when the request is about docs', () => {
    const prompt = ShippedConfig.load().personas.get('intake')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).not.toContain('ground the brief: the README');
    expect(prompt).toContain('Read the README only when the request itself is about the README or user-facing docs.');
  });
});
