import { describe, expect, it } from 'vitest';

import type { AnsweredQuestion, InboxEvent } from '../tasks/task-state.js';
import {
  buildDecisionLog,
  decisionCells,
  formatAnswers,
  newestFirst,
  sourceLabel,
  type DecisionEntry,
} from './decision-log.js';

const AT = '2026-12-14T21:49:12.000Z';
const ANSWERS: AnsweredQuestion[] = [
  { id: 'store', question: 'Which store?', choices: ['Redis'] },
  { id: 'formats', question: 'Which formats?', choices: ['CSV', 'JSON'] },
];

function only(event: InboxEvent): DecisionEntry {
  const [entry, ...rest] = buildDecisionLog('T-020', [event]);
  if (entry === undefined || rest.length > 0) throw new Error('expected exactly one entry');
  return entry;
}

describe('buildDecisionLog', () => {
  it('reads an answer with two questions', () => {
    const entry = only({ type: 'reply', stage: 'plan', text: 'Answers...', at: AT, source: 'tui', answers: ANSWERS });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'answer', stage: 'plan', source: 'tui', answers: ANSWERS, text: 'Answers...' });
    expect(decisionCells(entry)).toEqual([
      '2026-12-14 21:49',
      'T-020',
      'plan',
      'answer',
      'TUI',
      'Which store? -> Redis; Which formats? -> CSV, JSON',
    ]);
  });

  it('reads a reply', () => {
    const entry = only({ type: 'reply', stage: 'design', text: 'Use tabs.\nNot a modal.', at: AT, source: 'cli' });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'reply', stage: 'design', source: 'cli', text: 'Use tabs.\nNot a modal.' });
    expect(decisionCells(entry)).toEqual(['2026-12-14 21:49', 'T-020', 'design', 'reply', 'CLI', 'Use tabs.']);
  });

  it('reads an approval', () => {
    const entry = only({ type: 'approve', stage: 'plan', at: AT, source: 'skill' });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'approve', stage: 'plan', source: 'skill' });
    expect(decisionCells(entry)).toEqual(['2026-12-14 21:49', 'T-020', 'plan', 'approve', 'Claude session', '-']);
  });

  it('reads a pause with its reason', () => {
    const entry = only({ type: 'pause', at: AT, source: 'queue', reason: 'waits for T-012' });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'pause', source: 'queue', reason: 'waits for T-012' });
    expect(decisionCells(entry)).toEqual(['2026-12-14 21:49', 'T-020', '-', 'pause', 'queue', 'waits for T-012']);
  });

  it('puts a pause reason of several lines on one line', () => {
    const entry = only({ type: 'pause', at: AT, source: 'cli', reason: 'waits for T-012\n  and T-013' });

    expect(decisionCells(entry)[5]).toBe('waits for T-012 and T-013');
  });

  it('reads a pause without source or reason', () => {
    const entry = only({ type: 'pause', at: AT });

    expect(decisionCells(entry)).toEqual(['2026-12-14 21:49', 'T-020', '-', 'pause', 'unknown', '-']);
  });

  it('reads a stop', () => {
    const entry = only({ type: 'stop', at: AT });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'stop' });
    expect(decisionCells(entry)).toEqual(['2026-12-14 21:49', 'T-020', '-', 'stop', '-', '-']);
  });

  it('reads a resume', () => {
    const entry = only({ type: 'resume', at: AT });

    expect(entry).toEqual({ taskId: 'T-020', at: AT, kind: 'resume', from: undefined });
    expect(decisionCells(entry)).toEqual(['2026-12-14 21:49', 'T-020', '-', 'resume', '-', '-']);
  });

  it('reads a resume from an earlier stage', () => {
    const entry = only({ type: 'resume', from: 'build', at: AT });

    expect(decisionCells(entry)).toEqual(['2026-12-14 21:49', 'T-020', '-', 'resume', '-', 'from build']);
  });

  it('skips messages and keeps append order', () => {
    const log = buildDecisionLog('T-020', [
      { type: 'approve', stage: 'plan', at: '2026-12-14T10:00:00.000Z' },
      { type: 'message', text: 'Keep it small.', at: '2026-12-14T11:00:00.000Z' },
      { type: 'stop', at: '2026-12-14T12:00:00.000Z' },
    ]);

    expect(log.map((entry) => entry.kind)).toEqual(['approve', 'stop']);
  });

  it('labels a sourceless entry unknown', () => {
    const entry = only({ type: 'reply', stage: 'plan', text: 'Keep the old flag.', at: AT });

    expect(entry).toMatchObject({ kind: 'reply', source: undefined });
    expect(decisionCells(entry)[4]).toBe('unknown');
  });
});

describe('newestFirst', () => {
  it('merges tasks newest first', () => {
    const t1 = buildDecisionLog('T-001', [
      { type: 'approve', stage: 'plan', at: '2026-12-14T10:00:00.000Z' },
      { type: 'approve', stage: 'design', at: '2026-12-14T12:00:00.000Z' },
    ]);
    const t2 = buildDecisionLog('T-002', [{ type: 'stop', at: '2026-12-14T11:00:00.000Z' }]);

    const merged = newestFirst([t1, t2]).map((entry) => `${entry.taskId} ${entry.kind} ${entry.at.slice(11, 13)}`);

    expect(merged).toEqual(['T-001 approve 12', 'T-002 stop 11', 'T-001 approve 10']);
  });

  it('orders same-instant entries of one task newest first and keeps task id order across tasks', () => {
    const t1 = buildDecisionLog('T-001', [
      { type: 'resume', at: AT },
      { type: 'resume', from: 'build', at: AT },
    ]);
    const t2 = buildDecisionLog('T-002', [{ type: 'stop', at: AT }]);

    const merged = newestFirst([t1, t2]).map((entry) => decisionCells(entry).slice(1).join(' '));

    expect(merged).toEqual(['T-001 - resume - from build', 'T-001 - resume - -', 'T-002 - stop - -']);
  });
});

describe('sourceLabel', () => {
  it.each([
    ['tui', 'TUI'],
    ['skill', 'Claude session'],
    ['cli', 'CLI'],
    ['queue', 'queue'],
    [undefined, 'unknown'],
  ] as const)('%s reads %s', (source, label) => {
    expect(sourceLabel(source)).toBe(label);
  });
});

describe('formatAnswers', () => {
  it('joins choices with commas and questions with semicolons', () => {
    expect(formatAnswers(ANSWERS)).toBe('Which store? -> Redis; Which formats? -> CSV, JSON');
  });

  it('puts an Other answer of several lines on one line', () => {
    const answers = [{ id: 'store', question: 'Which store?', choices: ['Use SQLite.\n\nNo server to run.'] }];

    expect(formatAnswers(answers)).toBe('Which store? -> Use SQLite. No server to run.');
  });
});
