import { describe, expect, it } from 'vitest';

import type { DecisionEntry } from '../tasks/decision-log.js';

import { decisionsView, decisionTableLines, nextDecisionsFilter } from './decisions-overlay.js';
import { lineText } from './text/styled-text.js';

const AT = '2026-01-01T09:40:00.000Z';

function stopOf(taskId: string): DecisionEntry {
  return { taskId, at: AT, kind: 'stop' };
}

function replyWith(text: string): DecisionEntry {
  return { taskId: 'T-001', at: AT, kind: 'reply', stage: 'plan', source: 'cli', text };
}

describe('decisionsView', () => {
  it('offers each task with a decision once, in numeric id order', () => {
    const entries = [stopOf('T-1000'), stopOf('T-002'), stopOf('T-999'), stopOf('T-002')];

    expect(decisionsView(entries, undefined)).toEqual({
      taskIds: ['T-002', 'T-999', 'T-1000'],
      taskId: undefined,
      entries,
    });
  });

  it('keeps the entries of the filtered task', () => {
    const view = decisionsView([stopOf('T-002'), stopOf('T-001')], 'T-001');

    expect(view.taskId).toBe('T-001');
    expect(view.entries).toEqual([stopOf('T-001')]);
    expect(view.taskIds).toEqual(['T-001', 'T-002']);
  });

  it('shows all tasks when the filtered task has no decision left', () => {
    const view = decisionsView([stopOf('T-002')], 'T-001');

    expect(view.taskId).toBeUndefined();
    expect(view.entries).toEqual([stopOf('T-002')]);
  });
});

describe('nextDecisionsFilter', () => {
  const taskIds = ['T-001', 'T-002'];

  it.each([
    { from: undefined, delta: 1, to: 'T-001' },
    { from: 'T-001', delta: 1, to: 'T-002' },
    { from: 'T-002', delta: 1, to: undefined },
    { from: undefined, delta: -1, to: 'T-002' },
    { from: 'T-002', delta: -1, to: 'T-001' },
    { from: 'T-001', delta: -1, to: undefined },
  ] as const)('steps from $from by $delta to $to', ({ from, delta, to }) => {
    expect(nextDecisionsFilter({ taskId: from, taskIds }, delta)).toBe(to);
  });

  it('stays on all tasks when no task has a decision', () => {
    expect(nextDecisionsFilter({ taskId: undefined, taskIds: [] }, 1)).toBeUndefined();
  });
});

describe('decisionTableLines', () => {
  it('aligns the columns of every entry', () => {
    const lines = decisionTableLines([replyWith('Use tabs.'), stopOf('T-1000')], 80);

    expect(lines.map(lineText)).toEqual([
      '2026-01-01 09:40  T-001   plan  reply  CLI  Use tabs.',
      '2026-01-01 09:40  T-1000  -     stop   -    -',
    ]);
  });

  it('cuts a row at the width', () => {
    const [line] = decisionTableLines([replyWith('x'.repeat(200))], 60);

    expect(line === undefined ? '' : lineText(line)).toHaveLength(60);
  });

  it('drops the escape sequences of a reply', () => {
    const lines = decisionTableLines([replyWith('\u001B[31mred\u001B[0m')], 80);

    expect(lines.map(lineText)).toEqual(['2026-01-01 09:40  T-001  plan  reply  CLI  red']);
  });

  it('gives each column its tone', () => {
    const [line] = decisionTableLines([replyWith('Use tabs.')], 80);

    expect(line?.spans.map(piece => piece.tone)).toEqual(['dim', 'bright', 'text', 'cyan', 'dim', 'text']);
  });

  it('gives no rows for no entries', () => {
    expect(decisionTableLines([], 80)).toEqual([]);
  });
});
