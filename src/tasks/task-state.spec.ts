import { describe, expect, it } from 'vitest';

import {
  holdOf,
  InboxEventSchema,
  isOpen,
  isStopped,
  RESTING_STATUSES,
  TaskStatusSchema,
  TERMINAL_STATUSES,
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
  it('holds for every status but done and cancelled', () => {
    const closed = TaskStatusSchema.options.filter(status => !isOpen({ status }));

    expect(closed.toSorted()).toEqual(['cancelled', 'done']);
  });
});

describe('InboxEventSchema', () => {
  const at = '2026-12-15T05:57:25.805Z';
  const answered = { id: 'store', question: 'Which store?', choices: ['Redis (Recommended)'] };

  it.each([
    ['an old approve line', { type: 'approve', stage: 'plan', at }],
    ['an old reply line', { type: 'reply', stage: 'plan', text: 'Use Redis.', at }],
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
    ['the queue as a gate source', { type: 'approve', stage: 'plan', at, source: 'queue' }],
  ])('rejects %s', (_name, line) => {
    expect(InboxEventSchema.safeParse(line).success).toBe(false);
  });
});

describe('cancelled', () => {
  it('accepts cancelled and treats it as resting and terminal', () => {
    expect(TaskStatusSchema.parse('cancelled')).toBe('cancelled');
    expect(RESTING_STATUSES.has('cancelled')).toBe(true);
    expect([...TERMINAL_STATUSES].toSorted()).toEqual(['cancelled', 'done']);
  });
});
