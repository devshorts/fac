import { describe, expect, it } from 'vitest';

import type { AnsweredQuestion, InboxEvent } from './task-state.js';

import { buildDecisionLog, type DecisionEntry, newestFirst } from './decision-log.js';

const AT = '2026-12-14T21:49:12.000Z';

const ANSWERS: AnsweredQuestion[] = [
  { id: 'store', question: 'Which store?', choices: ['Redis'] },
  { id: 'formats', question: 'Which formats?', choices: ['CSV', 'JSON'] },
];

function only(event: InboxEvent): DecisionEntry {
  const [entry, ...rest] = buildDecisionLog('T-020', [event]);
  if (entry === undefined || rest.length > 0) {
    throw new Error('expected exactly one entry');
  }

  return entry;
}

describe('buildDecisionLog', () => {
  it('reads an answer with two questions', () => {
    const entry = only({ type: 'reply', stage: 'plan', text: 'Answers...', at: AT, source: 'tui', answers: ANSWERS });

    expect(entry).toEqual({
      taskId: 'T-020',
      at: AT,
      kind: 'answer',
      stage: 'plan',
      source: 'tui',
      answers: ANSWERS,
      text: 'Answers...',
    });
  });

  it('reads a reply', () => {
    const entry = only({ type: 'reply', stage: 'design', text: 'Use tabs.\nNot a modal.', at: AT, source: 'cli' });

    expect(entry).toEqual({
      taskId: 'T-020',
      at: AT,
      kind: 'reply',
      stage: 'design',
      source: 'cli',
      text: 'Use tabs.\nNot a modal.',
    });
  });

  it('reads an approval', () => {
    const entry = only({ type: 'approve', stage: 'plan', at: AT, source: 'skill' });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'approve', stage: 'plan', source: 'skill' });
  });

  it('reads a split with the tasks it made', () => {
    const entry = only({ type: 'split', stage: 'plan', tasks: ['T-021', 'T-022'], at: AT, source: 'cli' });

    expect(entry).toEqual({
      taskId: 'T-020',
      at: AT,
      kind: 'split',
      stage: 'plan',
      source: 'cli',
      tasks: ['T-021', 'T-022'],
    });
  });

  it('reads a pause with its reason', () => {
    const entry = only({ type: 'pause', at: AT, source: 'queue', reason: 'waits for T-012' });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'pause', source: 'queue', reason: 'waits for T-012' });
  });

  it('reads a pause without source or reason', () => {
    const entry = only({ type: 'pause', at: AT });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'pause', source: undefined, reason: undefined });
  });

  it('reads a stop', () => {
    const entry = only({ type: 'stop', at: AT });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'stop' });
  });

  it('reads a cancel with its reason', () => {
    const entry = only({ type: 'cancel', at: AT, source: 'cli', reason: 'dup of T-010' });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'cancel', source: 'cli', reason: 'dup of T-010' });
  });

  it('reads a cancel without a reason', () => {
    const entry = only({ type: 'cancel', at: AT, source: 'tui' });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'cancel', source: 'tui', reason: undefined });
  });

  it('reads a done with its source and reason', () => {
    const entry = only({ type: 'done', at: AT, source: 'skill', reason: 'works as designed' });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'done', source: 'skill', reason: 'works as designed' });
  });

  it('reads a resume', () => {
    const entry = only({ type: 'resume', at: AT });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'resume', from: undefined });
  });

  it('reads a resume from an earlier stage', () => {
    const entry = only({ type: 'resume', from: 'build', at: AT });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'resume', from: 'build' });
  });

  it('skips messages and renames and keeps append order', () => {
    const log = buildDecisionLog('T-020', [
      { type: 'approve', stage: 'plan', at: '2026-12-14T10:00:00.000Z' },
      { type: 'message', text: 'Keep it small.', at: '2026-12-14T11:00:00.000Z' },
      { type: 'rename', title: 'New title', at: '2026-12-14T11:30:00.000Z' },
      { type: 'stop', at: '2026-12-14T12:00:00.000Z' },
    ]);

    expect(log.map(entry => entry.kind)).toEqual(['approve', 'stop']);
  });

  it('reads a reply without a source', () => {
    const entry = only({ type: 'reply', stage: 'plan', text: 'Keep the old flag.', at: AT });

    expect(entry).toMatchObject({ kind: 'reply', source: undefined });
  });
});

describe('newestFirst', () => {
  it('merges tasks newest first', () => {
    const t1 = buildDecisionLog('T-001', [
      { type: 'approve', stage: 'plan', at: '2026-12-14T10:00:00.000Z' },
      { type: 'approve', stage: 'design', at: '2026-12-14T12:00:00.000Z' },
    ]);

    const t2 = buildDecisionLog('T-002', [{ type: 'stop', at: '2026-12-14T11:00:00.000Z' }]);

    const merged = newestFirst([t1, t2]).map(entry => `${entry.taskId} ${entry.kind} ${entry.at.slice(11, 13)}`);

    expect(merged).toEqual(['T-001 approve 12', 'T-002 stop 11', 'T-001 approve 10']);
  });

  it('orders same-instant entries of one task newest first and keeps task id order across tasks', () => {
    const t1 = buildDecisionLog('T-001', [
      { type: 'resume', at: AT },
      { type: 'resume', from: 'build', at: AT },
    ]);

    const t2 = buildDecisionLog('T-002', [{ type: 'stop', at: AT }]);

    const merged = newestFirst([t1, t2]);

    expect(merged).toEqual([
      { taskId: 'T-001', at: AT, kind: 'resume', from: 'build' },
      { taskId: 'T-001', at: AT, kind: 'resume', from: undefined },
      { taskId: 'T-002', at: AT, kind: 'stop' },
    ]);
  });
});
