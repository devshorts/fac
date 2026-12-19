import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../../../testing/shipped-config.js';

describe('shipped copy-pass persona', () => {
  it('ships the settings the default workflow depends on', () => {
    expect(ShippedConfig.load().personas.get('copy-pass')).toMatchObject({
      runner: 'agy',
      captureTo: 'copy-review.md',
    });
  });
});
