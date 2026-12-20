import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import {
  holdOf,
  InboxEventSchema,
  isOpen,
  isStopped,
  RESTING_STATUSES,
  RunRecordSchema,
  TaskStateSchema,
  TaskStatusSchema,
  TERMINAL_STATUSES,
  TicketRefSchema,
} from './task-state.js';

describe('holdOf', () => {
  it.each([
    { name: 'no reason', reason: undefined, expected: { source: 'cli' } },
    { name: 'a blank reason', reason: '   ', expected: { source: 'cli' } },
    { name: 'a padded reason', reason: '  waits for design ', expected: { source: 'cli', reason: 'waits for design' } },
  ])('$name', ({ reason, expected }) => {
    expect(holdOf('cli', reason)).toEqual(expected);
  });
});

describe('isStopped', () => {
  it('holds for blocked and failed only', () => {
    expect(TaskStatusSchema.options.filter(isStopped)).toEqual(['blocked', 'failed']);
  });
});

describe('isOpen', () => {
  it('holds for every status but done, cancelled and split', () => {
    const closed = TaskStatusSchema.options.filter(status => !isOpen({ status }));

    expect(closed.toSorted()).toEqual(['cancelled', 'done', 'split']);
  });
});

describe('RunRecordSchema', () => {
  it('parses a delivery recorded without digests', () => {
    const run = {
      runId: 'r1',
      stage: 'plan',
      kind: 'persona',
      persona: 'planner',
      startedAt: '2026-01-01T00:00:00.000Z',
      delivery: { files: ['plan.md'] },
    };

    expect(RunRecordSchema.parse(run)).toEqual(run);
  });

  it('parses the scope of a scope run', () => {
    const run = {
      runId: 'r1',
      stage: 'review',
      kind: 'persona',
      persona: 'reviewer',
      scope: 'a/b',
      startedAt: '2026-01-01T00:00:00.000Z',
    };

    expect(RunRecordSchema.parse(run)).toEqual(run);
  });
});

describe('TaskStateSchema', () => {
  it('parses a state with and without failureFeedback', () => {
    const task = EngineFixtures.task();

    expect(TaskStateSchema.parse(task)).not.toHaveProperty('failureFeedback');
    expect(TaskStateSchema.parse({ ...task, failureFeedback: 'ctx' })).toMatchObject({ failureFeedback: 'ctx' });
  });

  it('strips approvedPaths and the file list of a path hold', () => {
    const task = {
      ...EngineFixtures.task({ status: 'awaiting_gate' }),
      pathHold: { files: ['a.sql'], contents: { 'a.sql': 'a.sql@1' } },
      approvedPaths: ['b.sql'],
    };

    const parsed = TaskStateSchema.parse(task);

    expect(parsed.pathHold).toEqual({ contents: { 'a.sql': 'a.sql@1' } });
    expect(parsed).not.toHaveProperty('approvedPaths');
  });

  it.each([
    { name: 'without contents', pathHold: { files: ['a.sql'] } },
    { name: 'with no files', pathHold: { contents: {} } },
  ])('rejects a path hold $name', ({ pathHold }) => {
    const task = { ...EngineFixtures.task({ status: 'awaiting_gate' }), pathHold };

    expect(TaskStateSchema.safeParse(task).success).toBe(false);
  });

  it('rejects repliedWithAnswers without repliedStage', () => {
    const task = EngineFixtures.task({ repliedWithAnswers: true });

    expect(TaskStateSchema.safeParse(task).success).toBe(false);
  });

  it('parses repliedWithAnswers with repliedStage', () => {
    const task = EngineFixtures.task({ repliedStage: 'review', repliedWithAnswers: true });

    expect(TaskStateSchema.parse(task)).toEqual(task);
  });
});

describe('TicketRefSchema', () => {
  it.each(['javascript:alert(1)', 'file:///etc/passwd', 'https://linear.app/a b', ''])(
    'rejects a ticket url that is not http(s): "%s"',
    url => {
      expect(TicketRefSchema.safeParse({ source: 'Linear', id: 'ENG-123', url }).success).toBe(false);
    }
  );
});

describe('InboxEventSchema', () => {
  const at = '2026-12-15T05:57:25.805Z';
  const answered = { id: 'store', question: 'Which store?', choices: ['Redis (Recommended)'] };

  it.each([
    ['an old approve line', { type: 'approve', stage: 'plan', at }],
    ['a resume line without text', { type: 'resume', at }],
    ['a resume line with text', { type: 'resume', from: 'plan', text: 'Use Redis.', at }],
    ['an old reply line', { type: 'reply', stage: 'plan', text: 'Use Redis.', at }],
    ['a split', { type: 'split', stage: 'plan', tasks: ['T-070', 'T-071'], at, source: 'cli' }],
    ['an approve with a source', { type: 'approve', stage: 'plan', at, source: 'skill' }],
    [
      'a reply with a source and answers',
      { type: 'reply', stage: 'plan', text: 'x', at, source: 'tui', answers: [answered] },
    ],
  ])('parses %s', (_name, line) => {
    expect(InboxEventSchema.parse(line)).toEqual(line);
  });

  it.each([
    ['empty answers', { type: 'reply', stage: 'plan', text: 'x', at, answers: [] }],
    [
      'an answer without choices',
      { type: 'reply', stage: 'plan', text: 'x', at, answers: [{ ...answered, choices: [] }] },
    ],
    ['a split into no tasks', { type: 'split', stage: 'plan', tasks: [], at }],
    ['a split into something else than task ids', { type: 'split', stage: 'plan', tasks: ['store'], at }],
    ['the queue as a gate source', { type: 'approve', stage: 'plan', at, source: 'queue' }],
  ])('rejects %s', (_name, line) => {
    expect(InboxEventSchema.safeParse(line).success).toBe(false);
  });
});

describe('cancelled and split', () => {
  it.each(['cancelled', 'split'] as const)('accepts %s and treats it as resting and terminal', status => {
    expect(TaskStatusSchema.parse(status)).toBe(status);
    expect(RESTING_STATUSES.has(status)).toBe(true);
    expect(TERMINAL_STATUSES.has(status)).toBe(true);
  });
});
