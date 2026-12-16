import { describe, expect, it } from 'vitest';

import { runModelLabel } from './run-model-label.js';

describe('runModelLabel', () => {
  it.each([
    [{ model: 'sonnet' }, 'sonnet'],
    [{ model: 'sonnet', effort: 'low' }, 'sonnet (low)'],
    [{}, 'default'],
    [{ effort: 'low' }, 'default (low)'],
  ])('labels a persona run with %j', (launched, label) => {
    expect(runModelLabel({ kind: 'persona', ...launched })).toBe(label);
  });

  it.each(['setup', 'command', 'skipped'] as const)('gives a %s run no label', kind => {
    expect(runModelLabel({ kind })).toBeUndefined();
  });
});
