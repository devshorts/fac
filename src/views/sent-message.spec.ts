import { describe, expect, it } from 'vitest';

import { sentMessage } from './sent-message.js';

describe('sentMessage', () => {
  it('says at a gate that the gate stays open', () => {
    expect(sentMessage({ id: 'T-052', status: 'awaiting_gate' })).toBe('Sent to T-052. The gate stays open.');
  });

  it.each(['running', 'blocked', 'done'] as const)('names only the task while it is %s', status => {
    expect(sentMessage({ id: 'T-052', status })).toBe('Sent to T-052.');
  });
});
