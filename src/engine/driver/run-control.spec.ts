import { describe, expect, it } from 'vitest';

import type { RunControl } from '../../runners/runner.js';
import type { InboxEvent } from '../../tasks/task-state.js';

import { controlOf } from './run-control.js';

const AT = '2026-01-01T12:00:00.000Z';
const CANCEL: InboxEvent = { type: 'cancel', at: AT, source: 'cli' };
const MESSAGE: InboxEvent = { type: 'message', text: 'Support SSO too.', at: AT };
const PAUSE: InboxEvent = { type: 'pause', at: AT };
const STOP: InboxEvent = { type: 'stop', at: AT };

interface ControlCase {
  name: string;
  events: InboxEvent[];
  expected: RunControl;
}

describe('controlOf', () => {
  const cases: ControlCase[] = [
    { name: 'no event', events: [], expected: 'continue' },
    { name: 'a message', events: [MESSAGE], expected: 'continue' },
    { name: 'a pause', events: [PAUSE, MESSAGE], expected: 'pause' },
    { name: 'a stop', events: [STOP], expected: 'stop' },
    { name: 'a cancel', events: [CANCEL], expected: 'stop' },
    { name: 'a pause after a stop', events: [STOP, PAUSE], expected: 'stop' },
    { name: 'a cancel after a pause', events: [PAUSE, CANCEL], expected: 'stop' },
  ];

  it.each(cases)('$name -> $expected', ({ events, expected }) => {
    expect(controlOf(events)).toBe(expected);
  });
});
