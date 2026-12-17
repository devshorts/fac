import { describe, expect, expectTypeOf, it } from 'vitest';

import type { DecisionEntry } from '../tasks/decision-log.js';
import type { AnsweredQuestion } from '../tasks/task-state.js';

import { decisionCells, decisionLine, formatAnswers, sourceLabel } from './decision-text.js';

const TASK_AT = { taskId: 'T-020', at: '2026-12-14T21:49:12.000Z' };

const ANSWERS: AnsweredQuestion[] = [
  { id: 'store', question: 'Which store?', choices: ['Redis'] },
  { id: 'formats', question: 'Which formats?', choices: ['CSV', 'JSON'] },
];

describe('decisionCells', () => {
  it.each<{ name: string; entry: DecisionEntry; cells: string[] }>([
    {
      name: 'an answer with two questions',
      entry: { ...TASK_AT, kind: 'answer', stage: 'plan', source: 'tui', answers: ANSWERS, text: 'Answers...' },
      cells: ['plan', 'answer', 'TUI', 'Which store? -> Redis; Which formats? -> CSV, JSON'],
    },
    {
      name: 'the first line of a reply',
      entry: { ...TASK_AT, kind: 'reply', stage: 'design', source: 'cli', text: 'Use tabs.\nNot a modal.' },
      cells: ['design', 'reply', 'CLI', 'Use tabs.'],
    },
    {
      name: 'a reply without a source',
      entry: { ...TASK_AT, kind: 'reply', stage: 'plan', source: undefined, text: 'Keep the old flag.' },
      cells: ['plan', 'reply', 'unknown', 'Keep the old flag.'],
    },
    {
      name: 'an approval',
      entry: { ...TASK_AT, kind: 'approve', stage: 'plan', source: 'skill' },
      cells: ['plan', 'approve', 'Claude session', '-'],
    },
    {
      name: 'a split with the tasks it made',
      entry: { ...TASK_AT, kind: 'split', stage: 'plan', source: 'tui', tasks: ['T-021', 'T-022'] },
      cells: ['plan', 'split', 'TUI', 'into T-021, T-022'],
    },
    {
      name: 'a pause with its reason',
      entry: { ...TASK_AT, kind: 'pause', source: 'queue', reason: 'waits for T-012' },
      cells: ['-', 'pause', 'queue', 'waits for T-012'],
    },
    {
      name: 'a pause reason of several lines on one line',
      entry: { ...TASK_AT, kind: 'pause', source: 'cli', reason: 'waits for T-012\n  and T-013\n' },
      cells: ['-', 'pause', 'CLI', 'waits for T-012 and T-013'],
    },
    {
      name: 'a pause without source or reason',
      entry: { ...TASK_AT, kind: 'pause', source: undefined, reason: undefined },
      cells: ['-', 'pause', 'unknown', '-'],
    },
    { name: 'a stop', entry: { ...TASK_AT, kind: 'stop' }, cells: ['-', 'stop', '-', '-'] },
    {
      name: 'a cancel reason of several lines on one line',
      entry: { ...TASK_AT, kind: 'cancel', source: 'skill', reason: 'dup of T-010\n  and T-011\n' },
      cells: ['-', 'cancel', 'Claude session', 'dup of T-010 and T-011'],
    },
    {
      name: 'a cancel without a reason',
      entry: { ...TASK_AT, kind: 'cancel', source: 'tui', reason: undefined },
      cells: ['-', 'cancel', 'TUI', '-'],
    },
    {
      name: 'the reason of a done',
      entry: { ...TASK_AT, kind: 'done', source: 'cli', reason: 'works as designed' },
      cells: ['-', 'done', 'CLI', 'works as designed'],
    },
    { name: 'a resume', entry: { ...TASK_AT, kind: 'resume', from: undefined }, cells: ['-', 'resume', '-', '-'] },
    {
      name: 'a resume from an earlier stage',
      entry: { ...TASK_AT, kind: 'resume', from: 'build' },
      cells: ['-', 'resume', '-', 'from build'],
    },
  ])('prints $name', ({ entry, cells }) => {
    expect(decisionCells(entry)).toEqual(['2026-12-14 21:49', 'T-020', ...cells]);
  });

  it('has six labelled columns', () => {
    expectTypeOf(decisionCells).returns.toEqualTypeOf<
      readonly [when: string, task: string, stage: string, action: string, who: string, detail: string]
    >();
  });
});

describe('decisionLine', () => {
  it.each<{ name: string; entry: DecisionEntry; line: string }>([
    {
      name: 'every field',
      entry: { ...TASK_AT, kind: 'reply', stage: 'design', source: 'cli', text: 'Use tabs.' },
      line: '2026-12-14 21:49  design  reply  CLI  Use tabs.',
    },
    {
      name: 'only the time and the action of a stop',
      entry: { ...TASK_AT, kind: 'stop' },
      line: '2026-12-14 21:49  stop',
    },
    {
      name: 'the stage a resume starts from',
      entry: { ...TASK_AT, kind: 'resume', from: 'build' },
      line: '2026-12-14 21:49  resume  from build',
    },
  ])('prints $name', ({ entry, line }) => {
    expect(decisionLine(entry)).toBe(line);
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
