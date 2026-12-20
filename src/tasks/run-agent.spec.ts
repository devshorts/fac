import { describe, expect, it } from 'vitest';

import { runAgentLabel } from './run-agent.js';

describe('runAgentLabel', () => {
  it.each([
    { name: 'a run without a persona', run: {}, expected: undefined },
    { name: 'a root run', run: { persona: 'reviewer' }, expected: 'reviewer' },
    { name: 'a scope run', run: { persona: 'reviewer', scope: 'a/b' }, expected: 'reviewer for a/b' },
  ])('labels $name', ({ run, expected }) => {
    expect(runAgentLabel(run)).toBe(expected);
  });
});
