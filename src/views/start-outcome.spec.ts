import { describe, expect, it } from 'vitest';

import { resumedText, withStartOutcome } from './start-outcome.js';

describe('withStartOutcome', () => {
  it('keeps the text of a started task and adds the wait to one that waits', () => {
    expect(withStartOutcome('Approved T-001.', 'started')).toBe('Approved T-001.');

    expect(withStartOutcome('Approved T-001.', 'waits')).toBe(
      'Approved T-001. It goes on once a slot is free and its turn comes.'
    );
  });
});

describe('resumedText', () => {
  it.each([
    { status: 'ready', outcome: 'started', expected: 'Started T-001.' },
    {
      status: 'ready',
      outcome: 'waits',
      expected: 'Resumed T-001. It goes on once a slot is free and its turn comes.',
    },
    { status: 'failed', outcome: 'started', expected: 'Resumed T-001.' },
  ] as const)('$status and $outcome -> $expected', ({ status, outcome, expected }) => {
    expect(resumedText({ id: 'T-001', status }, outcome)).toBe(expected);
  });
});
