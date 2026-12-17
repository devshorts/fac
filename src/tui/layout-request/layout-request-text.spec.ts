import { describe, expect, it } from 'vitest';

import type { LayoutAskOutcome } from '../layout/agent/layout-agent.js';

import { outcomeStatus, workingText } from './layout-request-text.js';

const KEYS = { undoKey: 'U', newTaskKey: 'n' };
const NO_KEYS = { undoKey: undefined, newTaskKey: undefined };

const CHANGED: LayoutAskOutcome = { kind: 'changed', summary: 'Moved the list.' };
const DECLINED: LayoutAskOutcome = { kind: 'declined', reason: 'No widget shows a clock.' };
const OFFERING: LayoutAskOutcome = { ...DECLINED, taskTitle: 'Add a clock widget' };

const REJECTED: LayoutAskOutcome = {
  kind: 'rejected',
  issues: [
    { path: 'dashboard.ratio', message: 'too large' },
    { path: '', message: 'second' },
  ],
};

describe('workingText', () => {
  it('names the key that stops the agent, when there is one', () => {
    expect(workingText('E')).toBe('Changing the layout... E stops it.');
    expect(workingText(undefined)).toBe('Changing the layout...');
  });
});

describe('outcomeStatus', () => {
  it.each([
    { name: 'a change', outcome: CHANGED, keys: KEYS, text: 'Layout changed (U undoes it): Moved the list.' },
    { name: 'a change, no key', outcome: CHANGED, keys: NO_KEYS, text: 'Layout changed: Moved the list.' },
    {
      name: 'no change',
      outcome: { kind: 'unchanged', summary: 'Moved the list.' } as const,
      keys: KEYS,
      text: 'The layout is already like that.',
    },
    { name: 'a refusal', outcome: DECLINED, keys: KEYS, text: 'Layout unchanged: No widget shows a clock.' },
    {
      name: 'a missing widget',
      outcome: OFFERING,
      keys: KEYS,
      text: 'Layout unchanged (n files a task for it): No widget shows a clock.',
    },
    {
      name: 'a missing widget, no key',
      outcome: OFFERING,
      keys: NO_KEYS,
      text: 'Layout unchanged: No widget shows a clock.',
    },
  ])('reports $name', ({ outcome, keys, text }) => {
    expect(outcomeStatus(outcome, keys)).toEqual({ text, error: false });
  });

  it('reports the first problem of rejected trees as an error', () => {
    expect(outcomeStatus(REJECTED, KEYS)).toEqual({
      text: 'Layout unchanged: dashboard.ratio: too large',
      error: true,
    });
  });
});
