import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../../../testing/shipped-config.js';

describe('shipped ci-shepherd persona', () => {
  it('ships the settings the default workflow depends on', () => {
    expect(ShippedConfig.load().personas.get('ci-shepherd')).toMatchObject({ permissions: 'full', verdict: true });
  });

  it('runs on sonnet', () => {
    expect(ShippedConfig.load().personas.get('ci-shepherd')?.model).toBe('sonnet');
  });

  it('keeps its verdict when it stops on a git failure', () => {
    const prompt = ShippedConfig.load().personas.get('ci-shepherd')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('put `VERDICT: FAIL` on the line before it');
  });
});
