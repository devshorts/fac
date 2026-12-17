import { describe, expect, it } from 'vitest';

import type { InboxEvent } from '../tasks/task-state.js';

import { buildDecisionLog } from '../tasks/decision-log.js';
import { buildDecisions } from './task-decisions.js';

function cardLines(events: InboxEvent[], decisionsLines: string[] = []): string[] {
  return buildDecisions(buildDecisionLog('T-001', events), decisionsLines);
}

describe('buildDecisions', () => {
  it('lists approvals and gate replies, then decisions.md entries', () => {
    const decisions = cardLines(
      [
        { type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z' },
        { type: 'pause', at: '2026-01-01T11:30:00.000Z' },
        { type: 'split', stage: 'plan', tasks: ['T-002', 'T-003'], at: '2026-01-01T12:00:00.000Z', source: 'cli' },
        { type: 'message', text: 'Keep it small.', at: '2026-01-01T12:30:00.000Z' },
        { type: 'reply', stage: 'design', text: 'Use tabs.\nNot a modal.', at: '2026-01-01T13:00:00.000Z' },
      ],
      ['# Decisions', '- Tabs, not a modal (designer)', 'not a list line']
    );

    expect(decisions).toEqual([
      'Approved plan (unknown)',
      'Split at plan (CLI): into T-002, T-003',
      'Replied at design (unknown): Use tabs.',
      'Tabs, not a modal (designer)',
    ]);
  });

  it('labels entries with the recorded source', () => {
    const decisions = cardLines([
      { type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z', source: 'skill' },
      { type: 'reply', stage: 'design', text: 'Use tabs.', at: '2026-01-01T12:00:00.000Z', source: 'cli' },
    ]);

    expect(decisions).toEqual(['Approved plan (Claude session)', 'Replied at design (CLI): Use tabs.']);
  });

  it('says who ended a task as done and why', () => {
    const decisions = cardLines([
      { type: 'done', at: '2026-01-01T11:00:00.000Z', source: 'skill', reason: 'works as designed' },
    ]);

    expect(decisions).toEqual(['Ended as done (Claude session): works as designed']);
  });

  it('renders answers on one line', () => {
    const answers = [{ id: 'store', question: 'Which store?', choices: ['Redis'] }];

    const decisions = cardLines([
      {
        type: 'reply',
        stage: 'plan',
        text: 'Answers to the gate questions:',
        at: '2026-01-01T11:00:00.000Z',
        source: 'tui',
        answers,
      },
    ]);

    expect(decisions).toEqual(['Answered plan (TUI): Which store? -> Redis']);
  });

  it('leaves pauses, stops and resumes out', () => {
    const decisions = cardLines([
      { type: 'pause', at: '2026-01-01T11:00:00.000Z', source: 'cli', reason: 'lunch' },
      { type: 'stop', at: '2026-01-01T11:10:00.000Z' },
      { type: 'resume', at: '2026-01-01T11:20:00.000Z' },
    ]);

    expect(decisions).toEqual([]);
  });
});
