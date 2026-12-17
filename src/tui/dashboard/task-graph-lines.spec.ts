import { describe, expect, it } from 'vitest';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { StyledLine } from '../text/styled-text.js';

import { taskView } from '../../testing/fake-factory-app.js';
import { tonesOf } from '../../testing/span-tones.js';
import { dashboardRows } from '../../views/task-order.js';
import { lineText } from '../text/styled-text.js';
import { foldMarkerColumn, taskGraphColumns, taskGraphLine } from './task-graph-lines.js';
import { graphListContent } from './task-list-content.js';

interface DrawOptions {
  readonly width?: number;
  readonly doneParents?: readonly string[];
  readonly collapsed?: readonly string[];
  readonly selectedId?: string;
  readonly highlightedId?: string;
}

/** Every line of the graph of `views`. */
function graphLines(views: readonly TaskView[], options: DrawOptions = {}): StyledLine[] {
  const { width = 100, doneParents = [], collapsed = [], selectedId, highlightedId } = options;
  const content = graphListContent(dashboardRows(views, true), new Set(doneParents), new Set(collapsed));
  const columns = taskGraphColumns(content, width);

  return content.entries.flatMap(entry => {
    if (entry.kind === 'heading') {
      return [];
    }
    const taskId = entry.kind === 'task' ? entry.row.view.task.id : undefined;

    return [
      taskGraphLine({
        entry,
        columns,
        width,
        selected: taskId !== undefined && taskId === selectedId,
        highlighted: taskId !== undefined && taskId === highlightedId,
      }),
    ];
  });
}

/** T-002 and T-003 wait for the running T-001. */
const BRANCHED = [
  taskView('T-001', { status: 'running', stage: 'implement' }),
  taskView('T-002', { status: 'ready', queueRank: 'a0', dependsOn: ['T-001'] }),
  taskView('T-003', { status: 'ready', queueRank: 'a1', dependsOn: ['T-001'] }),
];

describe('taskGraphLine', () => {
  it('puts the fold marker, id, stage, status and title after the lanes, in aligned columns', () => {
    expect(graphLines(BRANCHED).map(lineText)).toEqual([
      'o   [-] T-001  implement  running  Task T-001',
      '|\\',
      'o |     T-002  plan       waiting  Task T-002',
      '  o     T-003  plan       waiting  Task T-003',
    ]);
  });

  it('keeps the lines dim and gives the o the tone of the status', () => {
    const [running, link] = graphLines(BRANCHED);

    expect(tonesOf(link)).toEqual([['|\\', 'dim']]);
    expect(tonesOf(running)).toContainEqual(['o', 'green']);
    expect(tonesOf(running)).toContainEqual(['running  ', 'green']);
  });

  it('tells the states apart', () => {
    const lines = graphLines([
      taskView('T-001', { status: 'done' }),
      taskView('T-002', { status: 'running' }),
      taskView('T-003', { status: 'awaiting_gate' }),
      taskView('T-004', { status: 'ready', dependsOn: ['T-001', 'T-002'] }),
      taskView('T-005', { status: 'ready', hold: { source: 'cli' } }),
      taskView('T-006', { status: 'failed' }),
    ]);

    const states = lines.flatMap(line => {
      const tones = tonesOf(line);
      const node = tones.find(([text]) => text === 'o');
      const status = tones.find(([text]) => /^(?:done|running|awaiting_gate|waiting|held|failed) /.test(text));

      return node === undefined || status === undefined ? [] : [[status[0].trim(), status[1], node[1]]];
    });

    expect(states.toSorted()).toEqual([
      ['awaiting_gate', 'yellow', 'yellow'],
      ['done', 'dim', 'dim'],
      ['failed', 'yellow', 'yellow'],
      ['held', 'text', 'text'],
      ['running', 'green', 'green'],
      ['waiting', 'text', 'text'],
    ]);
  });

  it('shows the id and title of a highlighted task in cyan and keeps its other tones', () => {
    const [line] = graphLines(BRANCHED, { highlightedId: 'T-001' });

    const cyan = line?.spans.filter(piece => piece.tone === 'cyan');

    expect(cyan?.map(piece => [piece.text.trim(), piece.bold ?? false])).toEqual([
      ['T-001', true],
      ['Task T-001', false],
    ]);

    expect(tonesOf(line)).toContainEqual(['running  ', 'green']);
  });

  it('fills the selected row over the full width, lanes included', () => {
    const [line] = graphLines(BRANCHED, { selectedId: 'T-001', width: 80 });

    expect(lineText(line ?? { spans: [] })).toHaveLength(80);
    expect(line?.spans.every(piece => piece.background === 'cyan' && piece.tone === 'ink')).toBe(true);
  });

  it('keeps the link to a landed parent whole and cuts the title first', () => {
    const child = taskView('T-060', { status: 'ready', parent: 'T-059' });
    const titled = { ...child, task: { ...child.task, title: 'Show the parent of a task that was split' } };

    const [line] = graphLines([titled], { width: 60, doneParents: ['T-059'] });

    const text = lineText(line ?? { spans: [] });
    expect(text).toMatch(/^o {5}T-060 {2}plan {2}queued {2}Show .*\.\.\. \(part of T-059\)$/);
    expect(text).toHaveLength(60);
    expect(tonesOf(line).at(-1)).toEqual([' (part of T-059)', 'dim']);
  });

  it('shrinks stage and status before the title gets fewer than 20 columns', () => {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'implementation' });
    const titled = { ...view, task: { ...view.task, title: 'A title that is longer than the room' } };

    const [line] = graphLines([titled], { width: 50 });

    expect(lineText(line ?? { spans: [] }).slice(-20)).toBe('A title that is l...');
  });

  it('ends lanes longer than half the width in an ellipsis', () => {
    const roots = Array.from({ length: 20 }, (_, index) => `T-1${String(index).padStart(2, '0')}`);

    const lines = graphLines(
      [
        ...roots.map((id, index) => taskView(id, { status: 'ready', queueRank: `a${index.toString(36)}` })),
        taskView('T-200', { status: 'ready', queueRank: 'b00', dependsOn: roots }),
      ],
      { width: 60 }
    ).map(lineText);

    const last = lines.find(text => text.includes('T-119')) ?? '';
    expect(last.slice(0, 30)).toBe(`${'| '.repeat(13)}|...`);
    expect(last.slice(30)).toMatch(/^ (?:\[-\]| {3}) T-119 {2}/);
    expect(lines.filter(text => text.length > 60)).toEqual([]);
  });
});

describe('taskGraphLine of a collapsed task', () => {
  const [root, ...waiting] = BRANCHED;

  it('shows [+] and how many tasks it hides', () => {
    const [line] = graphLines(BRANCHED, { collapsed: ['T-001'] });

    expect(lineText(line ?? { spans: [] })).toBe('o [+] T-001  implement  running  2 hidden Task T-001');
    expect(tonesOf(line)).toContainEqual(['2 hidden ', 'dim']);
  });

  it('adds a yellow ! when a hidden task needs a person', () => {
    const blocked = taskView('T-004', { status: 'blocked', dependsOn: ['T-002'] });

    const [line] = graphLines([...BRANCHED, blocked], { collapsed: ['T-001'] });

    expect(lineText(line ?? { spans: [] })).toContain('  3 hidden ! Task T-001');
    expect(line?.spans).toContainEqual({ text: '! ', tone: 'yellow', bold: true });
  });

  it('cuts the title before the count', () => {
    const titled =
      root === undefined ? [] : [{ ...root, task: { ...root.task, title: 'A title longer than the room' } }];

    const [line] = graphLines([...titled, ...waiting], { collapsed: ['T-001'], width: 60 });

    const text = lineText(line ?? { spans: [] });
    expect(text).toMatch(/ 2 hidden A title .*\.\.\.$/);
    expect(text).toHaveLength(60);
  });

  it('draws the marker at foldMarkerColumn', () => {
    const content = graphListContent(dashboardRows(BRANCHED, true), new Set(), new Set());

    const column = foldMarkerColumn(taskGraphColumns(content, 100));

    expect(lineText(graphLines(BRANCHED)[0] ?? { spans: [] }).slice(column, column + 3)).toBe('[-]');
  });
});
