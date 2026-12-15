import { describe, expect, it } from 'vitest';

import type { TaskView } from '../../engine/engine-contracts.js';
import { taskView } from '../../testing/fake-factory-app.js';
import type { DashboardRow } from '../../views/task-order.js';
import { dashboardLayout } from '../screen-layout.js';
import { lineText } from '../text/styled-text.js';
import { ELLIPSIS } from '../text/word-wrap.js';
import { taskDetailLines, taskRowColumns, taskRowLine, type TaskRowEntry } from './task-list-lines.js';

const WIDE = dashboardLayout({ columns: 160, rows: 40 });
const LONG_TITLE = 'Dashboard: show task titles and keep the detail pane inside its card';

function activeRow(view: TaskView): DashboardRow {
  return { view, group: 'active' };
}

function entry(view: TaskView, waiting?: string): TaskRowEntry {
  return { row: activeRow(view), waiting };
}

function titled(id: string, title: string, options: Parameters<typeof taskView>[1]): TaskView {
  const view = taskView(id, options);
  return { ...view, task: { ...view.task, title } };
}

/** Each entry's row text, with columns sized across all of them. */
function rowTexts(entries: readonly TaskRowEntry[], width: number): string[] {
  const columns = taskRowColumns(entries, width);
  return entries.map(({ row, waiting }) => lineText(taskRowLine({ row, waiting, selected: false, width, columns })));
}

describe('taskRowLine', () => {
  it('shows a readable title at the split list width', () => {
    const view = titled('T-029', LONG_TITLE, { status: 'running', stage: 'implement' });

    const [line] = rowTexts([entry(view)], WIDE.listWidth);

    expect(line).toContain(LONG_TITLE.slice(0, 20));
  });

  it('ends a title cut to fit with an ellipsis and never exceeds the width', () => {
    const view = titled('T-029', LONG_TITLE, { status: 'running', stage: 'implement' });

    const [line] = rowTexts([entry(view)], WIDE.listWidth);

    expect(line).toHaveLength(WIDE.listWidth);
    expect(line?.endsWith(ELLIPSIS)).toBe(true);
  });

  it('sizes status and stage to the longest value and leaves no waiting column when nothing waits', () => {
    const view = taskView('T-001', { status: 'running', stage: 'implement' });

    const [line] = rowTexts([entry(view)], 100);

    expect(line).toBe('   T-001  -       running  implement  Task T-001');
  });

  it('aligns every title when some rows wait', () => {
    const entries = [
      entry(titled('T-001', 'first', { status: 'awaiting_gate', stage: 'plan' }), 'approve plan'),
      entry(titled('T-002', 'second', { status: 'running', stage: 'implement' })),
    ];

    const lines = rowTexts(entries, 120);

    expect(lines[0]).toBe('!  T-001  -       awaiting_gate  plan       approve plan  first');
    expect(lines[0]?.indexOf('first')).toBe(lines[1]?.indexOf('second'));
  });

  it('shrinks the widest columns so the title keeps 20 columns', () => {
    const entries = [
      entry(titled('T-001', LONG_TITLE, { status: 'awaiting_gate', stage: 'implement' }), 'answer questions'),
      entry(titled('T-002', 'second', { status: 'running', stage: 'plan' })),
    ];

    const lines = rowTexts(entries, WIDE.listWidth);

    expect(lines[0]).toContain(`${LONG_TITLE.slice(0, 17)}${ELLIPSIS}`);
    expect(lines[0]).toContain(`await${ELLIPSIS}`);
    expect(lines.every((line) => line.length <= WIDE.listWidth)).toBe(true);
    expect(lines[0]?.indexOf(LONG_TITLE.slice(0, 5))).toBe(lines[1]?.indexOf('second'));
  });

  it('gives the title what is left when the width cannot hold 20 columns', () => {
    const view = titled('T-001', LONG_TITLE, { status: 'running', stage: 'implement' });

    const [line] = rowTexts([entry(view)], 40);

    expect(line).toHaveLength(40);
    expect(line?.startsWith('   T-001  -       ')).toBe(true);
    expect(line?.endsWith(ELLIPSIS)).toBe(true);
  });

  it.each([
    { status: 'awaiting_gate', tone: 'yellow', marker: '!' },
    { status: 'running', tone: 'green', marker: ' ' },
    { status: 'done', tone: 'dim', marker: ' ' },
  ] as const)('colours the $status status $tone', ({ status, tone, marker }) => {
    const row = activeRow(taskView('T-001', { status }));
    const line = taskRowLine({ row, waiting: undefined, selected: false, width: 100, columns: taskRowColumns([{ row, waiting: undefined }], 100) });

    expect(lineText(line)[0]).toBe(marker);
    expect(line.spans.find((piece) => piece.text.startsWith(status))?.tone).toBe(tone);
  });

  it('fills the selected row', () => {
    const row = activeRow(taskView('T-001', { status: 'running' }));
    const line = taskRowLine({ row, waiting: undefined, selected: true, width: 40, columns: taskRowColumns([{ row, waiting: undefined }], 40) });

    expect(line.spans.every((piece) => piece.background === 'cyan' && piece.tone === 'ink')).toBe(true);
    expect(lineText(line)).toHaveLength(40);
  });

  it('shows a queued row with its place, queue status and dim marker', () => {
    const row: DashboardRow = {
      view: taskView('T-005', { status: 'ready', queueRank: 'a0' }),
      group: 'queued',
      queuePosition: 12,
      queueStatus: 'held',
      queueMarker: 'held by cli',
    };

    const line = taskRowLine({ row, waiting: undefined, selected: false, width: 120, columns: taskRowColumns([{ row, waiting: undefined }], 120) });

    expect(lineText(line)).toMatch(/^12 T-005 +- +held .*Task T-005 \(held by cli\)$/);
    expect(line.spans.at(-1)).toMatchObject({ text: ' (held by cli)', tone: 'dim' });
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

  it('hard-breaks a 90-character branch inside the detail width', () => {
    const view = taskView('T-001', { status: 'running' });
    const branch = `factory/${'b'.repeat(82)}`;
    const long = { ...view, task: { ...view.task, branch } };

    const lines = taskDetailLines({
      view: long,
      waiting: undefined,
      resumeCommand: undefined,
      files: [],
      nextFile: undefined,
      width: WIDE.detailWidth,
    }).map(lineText);

    expect(lines.every((line) => line.length <= WIDE.detailWidth)).toBe(true);
    const start = lines.findIndex((line) => line.startsWith('branch    factory/'));
    const branchText = lines
      .slice(start, start + 2)
      .map((line) => line.slice(10))
      .join('');
    expect(branchText).toBe(branch);
  });
});
