import { describe, expect, it } from 'vitest';

import type { TaskStatus } from '../../tasks/task-state.js';

import { taskView } from '../../testing/fake-factory-app.js';
import { raisedHiddenGate } from './raised-gate.js';

function viewsWith(status: TaskStatus) {
  return [taskView('T-001', { status: 'running' }), taskView('T-002', { status, dependsOn: ['T-001'] })];
}

describe('raisedHiddenGate', () => {
  it.each([
    { name: 'a hidden task that now waits at a gate', before: viewsWith('running'), raised: 'T-002' },
    { name: 'a hidden task that is new and waits at a gate', before: [], raised: 'T-002' },
    { name: 'nothing for a gate that was already open', before: viewsWith('awaiting_gate'), raised: undefined },
  ])('finds $name', ({ before, raised }) => {
    const hiddenUnder = new Map([['T-002', 'T-001']]);

    expect(raisedHiddenGate({ before, now: viewsWith('awaiting_gate'), hiddenUnder })).toBe(raised);
  });

  it('ignores a gate on a visible task and another status on a hidden one', () => {
    const before = viewsWith('running');
    const hiddenUnder = new Map([['T-002', 'T-001']]);

    expect(raisedHiddenGate({ before, now: viewsWith('awaiting_gate'), hiddenUnder: new Map() })).toBeUndefined();
    expect(raisedHiddenGate({ before, now: viewsWith('blocked'), hiddenUnder })).toBeUndefined();
  });
});
