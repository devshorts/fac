import { describe, expect, it } from 'vitest';

import { answeredText, resumedText, withStartOutcome } from './start-outcome.js';

describe('withStartOutcome', () => {
  it('says a driver started for a started task and adds the wait to one that waits', () => {
    expect(withStartOutcome('Approved T-001.', 'started')).toBe('Approved T-001. A driver started for it.');

    expect(withStartOutcome('Approved T-001.', 'waits')).toBe(
      'Approved T-001. It goes on once a slot is free and its turn comes.'
    );
  });
});

describe('resumedText', () => {
  it.each([
    { status: 'ready', outcome: 'started', expected: 'Resumed T-001. A driver started for it.' },
    {
      status: 'ready',
      outcome: 'waits',
      expected: 'Resumed T-001. It goes on once a slot is free and its turn comes.',
    },
    { status: 'failed', outcome: 'started', expected: 'Resumed T-001. A driver started for it.' },
  ] as const)('$status and $outcome -> $expected', ({ status, outcome, expected }) => {
    expect(resumedText({ id: 'T-001', status }, outcome)).toBe(expected);
  });
});

describe('answeredText', () => {
  it('says a driver started for a settled answer', () => {
    expect(answeredText('T-001', { outcome: 'started', settles: true })).toBe(
      'Answered T-001; the stage revises once, then the task goes past the gate unless fac holds it. ' +
        'A driver started for it.'
    );
  });
});
