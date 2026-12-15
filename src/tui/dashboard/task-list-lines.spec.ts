import { describe, expect, it } from 'vitest';

import { taskView } from '../../testing/fake-factory-app.js';
import { lineText } from '../text/styled-text.js';
import { taskDetailLines, taskRowLine } from './task-list-lines.js';

describe('taskRowLine', () => {
  it('cuts a long title to the width', () => {
    const view = taskView('T-001', { status: 'running' });
    const long = { ...view, task: { ...view.task, title: 'x'.repeat(200) } };

    const line = lineText(taskRowLine({ view: long, waiting: undefined, selected: false, width: 80 }));

    expect(line).toHaveLength(80);
    expect(line.startsWith('  T-001  -       running')).toBe(true);
  });

  it.each([
    { status: 'awaiting_gate', tone: 'yellow', marker: '!' },
    { status: 'running', tone: 'green', marker: ' ' },
    { status: 'done', tone: 'dim', marker: ' ' },
  ] as const)('colours the $status status $tone', ({ status, tone, marker }) => {
    const line = taskRowLine({ view: taskView('T-001', { status }), waiting: undefined, selected: false, width: 100 });

    expect(lineText(line)[0]).toBe(marker);
    expect(line.spans.find((piece) => piece.text.startsWith(status))?.tone).toBe(tone);
  });

  it('fills the selected row', () => {
    const line = taskRowLine({ view: taskView('T-001', { status: 'running' }), waiting: undefined, selected: true, width: 40 });

    expect(line.spans.every((piece) => piece.background === 'cyan' && piece.tone === 'ink')).toBe(true);
    expect(lineText(line)).toHaveLength(40);
  });
});

describe('taskDetailLines', () => {
  it('wraps fields at the width with a 10-column label column', () => {
    const view = taskView('T-001', { status: 'blocked', note: 'word '.repeat(20).trim() });

    const lines = taskDetailLines({
      view,
      waiting: 'blocked',
      resumeCommand: undefined,
      files: ['brief.md'],
      nextFile: 'brief.md',
      width: 40,
    }).map(lineText);

    expect(lines[0]).toBe('Waiting on you: blocked');
    expect(lines.every((line) => line.length <= 40)).toBe(true);
    const note = lines.findIndex((line) => line.startsWith('note'));
    expect(lines[note + 1]?.startsWith(' '.repeat(10))).toBe(true);
    expect(lines).toContain('files     [brief.md]');
  });
});
