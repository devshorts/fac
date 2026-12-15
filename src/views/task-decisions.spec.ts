import { describe, expect, it } from 'vitest';

import type { InboxEvent } from '../tasks/task-state.js';
import { buildDecisions } from './task-decisions.js';

const EVENTS: InboxEvent[] = [
  { type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z' },
  { type: 'pause', at: '2026-01-01T11:30:00.000Z' },
  { type: 'message', text: 'Keep it small.', at: '2026-01-01T12:30:00.000Z' },
  { type: 'reply', stage: 'design', text: 'Use tabs.\nNot a modal.', at: '2026-01-01T13:00:00.000Z' },
];

describe('buildDecisions', () => {
  it('lists approvals and gate replies, then decisions.md entries', () => {
    const decisions = buildDecisions(EVENTS, ['# Decisions', '- Tabs, not a modal (designer)', 'not a list line']);

    expect(decisions).toEqual(['Approved plan (you)', 'Replied at design: Use tabs. (you)', 'Tabs, not a modal (designer)']);
  });
});
