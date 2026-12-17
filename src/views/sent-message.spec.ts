import { describe, expect, it } from 'vitest';

import { sentMessage } from './sent-message.js';

describe('sentMessage', () => {
  it('says at a gate that the gate stays open', () => {
    expect(sentMessage({ id: 'T-052', status: 'awaiting_gate' })).toBe('Sent to T-052. The gate stays open.');
  });

  it('says in a brainstorm that the mode stays on', () => {
    expect(sentMessage({ id: 'T-052', status: 'brainstorming' })).toBe(
      'Sent to T-052. The task stays in brainstorm mode.'
    );
  });

  it.each(['running', 'blocked', 'done'] as const)('names only the task while it is %s', status => {
    expect(sentMessage({ id: 'T-052', status })).toBe('Sent to T-052.');
  });
});
