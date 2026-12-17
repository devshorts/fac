import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { taskView } from '../testing/fake-factory-app.js';
import { SavingEditorHandoff } from '../testing/saving-editor-handoff.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { mouseNote } from './help-overlay.js';
import { DEFAULT_KEY_BINDINGS } from './key-binding-set.js';
import { HELP_SECTIONS, REORDER_TERMINAL_NOTE } from './key-bindings.js';

const harnesses: TuiHarness[] = [];

async function started(views: TaskView[], handoff?: SavingEditorHandoff): Promise<TuiHarness> {
  const h = TuiHarness.create(views, { appProps: { handoff } });
  harnesses.push(h);
  await h.start();

  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

const RUN = EngineFixtures.run({ stage: 'plan', startedAt: '2026-01-01T00:00:00.000Z' });

/** Running T-001, then queued T-002, T-003, T-004 ranked in that order. */
function queueViews(): TaskView[] {
  return [
    taskView('T-001', { status: 'running', runs: [RUN] }),
    taskView('T-002', { status: 'ready', queueRank: 'a0' }),
    taskView('T-003', { status: 'ready', queueRank: 'a1' }),
    taskView('T-004', { status: 'ready', queueRank: 'a2' }),
  ];
}

/** Task ids in the order the list shows them: rows open with the three-column gutter, the detail box does not. */
function listOrder(frame: string): string[] {
  return [...frame.matchAll(/^│ [ !\d]{3}(T-\d{3}) /gm)].map(match => match[1] ?? '');
}

/** Presses down until `taskId` is selected, waiting for each step so a fast key never reads a stale selection. */
async function selectDown(h: TuiHarness, ...path: string[]): Promise<void> {
  for (const taskId of path) {
    await h.press(KEYS.down);
    await h.waitFor(() => h.selectedTaskId() === taskId);
  }
}

/** Presses a reorder key and waits until the list shows `order`. */
async function reorder(h: TuiHarness, key: string, order: readonly string[]): Promise<void> {
  await h.press(key);
  await h.waitFor(frame => listOrder(frame).join() === order.join());
}

describe('TUI App task list', () => {
  it('lists tasks that need you first, then running, then the rest, hiding done', async () => {
    const h = await started([
      taskView('T-001', { status: 'running' }),
      taskView('T-002', { status: 'done' }),
      taskView('T-003', { status: 'awaiting_gate' }),
      taskView('T-004', { status: 'paused' }),
    ]);

    const frame = h.frame();

    expect(frame.indexOf('T-003')).toBeGreaterThanOrEqual(0);
    expect(frame.indexOf('T-003')).toBeLessThan(frame.indexOf('T-001'));
    expect(frame.indexOf('T-001')).toBeLessThan(frame.indexOf('T-004'));
    expect(frame).not.toContain('T-002');
  });

  it("shows each task's size in the list and the selected task's size in the detail pane status line", async () => {
    const h = await started([
      taskView('T-001', { status: 'running', size: { value: 'small', source: 'given' } }),
      taskView('T-002', { status: 'running' }),
    ]);

    const lines = h.frame().split('\n');

    expect(lines.find(line => line.includes('T-001') && line.includes('Task T-001'))).toMatch(
      /T-001\s+small\s+running/
    );

    expect(lines.find(line => line.includes('T-002') && line.includes('Task T-002'))).toMatch(/T-002\s+-\s+running/);
    expect(h.frame()).toContain('plan  small  running');
  });

  it('shows the task note in the detail pane', async () => {
    const h = await started([taskView('T-001', { status: 'awaiting_gate', note: 'Approving merges PR #3.' })]);

    expect(h.frame()).toContain('Approving merges PR #3.');
  });

  it('groups active tasks, then the numbered queue with markers, then done tasks after A', async () => {
    const h = await started([
      taskView('T-001', { status: 'running', runs: [RUN] }),
      taskView('T-002', { status: 'done', runs: [RUN] }),
      taskView('T-003', { status: 'ready', queueRank: 'a1', hold: { source: 'cli' } }),
      taskView('T-004', { status: 'paused' }),
      taskView('T-005', { status: 'ready', queueRank: 'a0', dependsOn: ['T-001'] }),
    ]);

    const frame = h.frame();
    expect(frame).toContain('Queue');
    expect(frame).not.toContain('Done');
    expect(frame).toMatch(/ 1 T-005 +- +waiting .*Task T-005 \(waits for/);
    expect(frame).toMatch(/ 2 T-003 +- +held .*Task T-003 \(held by cli\)/);
    expect(frame.indexOf('T-004')).toBeLessThan(frame.indexOf('Queue'));

    await h.press('A');
    expect(h.frame()).toContain('Done');
    expect(h.frame().indexOf('Done')).toBeGreaterThan(h.frame().indexOf('T-003'));
  });

  it.each([
    ['shift+down', '\u001B[1;2B'],
    ['J', 'J'],
    ['alt+down', '\u001B[1;3B'],
    ['esc-prefixed option+down', '\u001B\u001B[B'],
  ])('%s moves the selected queued task down one place', async (_name, key) => {
    const h = await started(queueViews());
    await selectDown(h, 'T-002');

    await reorder(h, key, ['T-001', 'T-003', 'T-002', 'T-004']);

    expect(h.app.moveQueued).toHaveBeenCalledWith('T-002', { kind: 'down' });
    expect(h.selectedTaskId()).toBe('T-002');
    expect(h.frame()).toContain('Moved T-002 to 2 of 3.');
  });

  it.each([
    ['shift+up', '\u001B[1;2A'],
    ['K', 'K'],
    ['alt+up', '\u001B[1;3A'],
    ['esc-prefixed option+up', '\u001B\u001B[A'],
  ])('%s moves the selected queued task up one place', async (_name, key) => {
    const h = await started(queueViews());
    await selectDown(h, 'T-002', 'T-003');

    await reorder(h, key, ['T-001', 'T-003', 'T-002', 'T-004']);

    expect(h.app.moveQueued).toHaveBeenCalledWith('T-003', { kind: 'up' });
    expect(h.selectedTaskId()).toBe('T-003');
  });

  it.each([
    ['T', 'T'],
    ['shift+home', '\u001B[1;2H'],
  ])('%s moves the selected queued task to the top', async (_name, key) => {
    const h = await started(queueViews());
    await selectDown(h, 'T-002', 'T-003', 'T-004');

    await reorder(h, key, ['T-001', 'T-004', 'T-002', 'T-003']);

    expect(h.app.moveQueued).toHaveBeenCalledWith('T-004', { kind: 'top' });
    expect(h.selectedTaskId()).toBe('T-004');
  });

  it.each([
    ['B', 'B'],
    ['shift+end', '\u001B[1;2F'],
  ])('%s moves the selected queued task to the bottom', async (_name, key) => {
    const h = await started(queueViews());
    await selectDown(h, 'T-002');

    await reorder(h, key, ['T-001', 'T-003', 'T-004', 'T-002']);

    expect(h.app.moveQueued).toHaveBeenCalledWith('T-002', { kind: 'bottom' });
  });

  it('keeps the selection on a moved task that was the implicit first selection', async () => {
    const h = await started(queueViews().slice(1));

    await reorder(h, 'J', ['T-003', 'T-002', 'T-004']);

    expect(h.selectedTaskId()).toBe('T-002');
  });

  it('keeps the place in the f file cycle when the selected task moves', async () => {
    const handoff = new SavingEditorHandoff('');
    const h = await started(queueViews(), handoff);

    ['brief.md', 'plan.md'].forEach(name => {
      h.writeTaskFile('T-002', name, 'x');
    });

    await selectDown(h, 'T-002');
    await h.press('f');
    expect(handoff.runs.at(-1)?.at(-1)).toMatch(/T-002.*brief\.md$/);

    await reorder(h, 'J', ['T-001', 'T-003', 'T-002', 'T-004']);
    await h.press('f');

    expect(handoff.runs.at(-1)?.at(-1)).toMatch(/T-002.*plan\.md$/);
  });

  it('says when the task is already first or last', async () => {
    const h = await started(queueViews());

    await selectDown(h, 'T-002');
    await h.press('K');
    await h.waitFor(frame => frame.includes('T-002 is already first.'));

    await selectDown(h, 'T-003', 'T-004');
    await h.press('B');
    await h.waitFor(frame => frame.includes('T-004 is already last.'));
    expect(h.app.moveQueued).not.toHaveBeenCalled();
  });

  it.each(['J', 'K', 'T', 'B', '\u001B[1;2B', '\u001B[1;3A'])('%j on a running task changes nothing', async key => {
    const h = await started(queueViews());

    await h.press(key);
    await h.waitFor(frame => frame.includes('T-001 has started; only queued tasks can change.'));

    expect(h.app.moveQueued).not.toHaveBeenCalled();
    expect(listOrder(h.frame())).toEqual(['T-001', 'T-002', 'T-003', 'T-004']);
    expect(h.selectedTaskId()).toBe('T-001');
  });

  it('names the tasks the queue started at launch', async () => {
    const h = TuiHarness.create(queueViews(), { appProps: { startedFromQueue: ['T-005', 'T-012'] } });
    harnesses.push(h);
    await h.start();

    expect(h.frame()).toContain('Started T-005, T-012 from the queue.');
  });

  it('sends a one-line reply typed after r', async () => {
    const h = await started([taskView('T-001', { status: 'awaiting_gate' })]);

    await h.press('r');
    await h.type('use the cache');
    await h.press(KEYS.enter);

    expect(h.app.reply).toHaveBeenCalledWith('T-001', 'use the cache', 'tui');
  });

  it('shows every key binding in the ? overlay, scrolling with j', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const h = await started([taskView('T-001', { status: 'running' })]);
    const lastLine = mouseNote(DEFAULT_KEY_BINDINGS);

    await h.press('?');
    const seen = [h.frame()];

    for (let press = 0; press < 131 && !seen.at(-1)?.includes(lastLine); press += 1) {
      await h.press('j');
      seen.push(h.frame());
    }
    const text = seen.join('\n');

    for (const row of HELP_SECTIONS.flatMap(section => DEFAULT_KEY_BINDINGS.helpRows(section.id))) {
      expect(text).toContain(row.key);
      expect(text).toContain(row.description);
    }

    for (const line of REORDER_TERMINAL_NOTE.split('\n')) {
      expect(text).toContain(line);
    }
    expect(text).toContain(lastLine);
    expect(h.frame().split('\n')).toHaveLength(40);
    expect(errors.mock.calls.filter(call => String(call[0]).includes('same key'))).toEqual([]);
    errors.mockRestore();
  });

  it('A toggles done tasks and a does not', async () => {
    const h = await started([taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'done' })]);

    await h.press('a');
    expect(h.frame()).not.toContain('T-002');
    expect(h.frame()).toContain('T-001 has no gate to approve (running).');

    await h.press('A');
    expect(h.frame()).toContain('T-002');
  });

  it('A shows cancelled tasks with the done ones', async () => {
    const h = await started([taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'cancelled' })]);

    expect(h.frame()).not.toContain('T-002');

    await h.press('A');
    expect(h.frame()).toContain('Done');
    expect(h.frame()).toContain('T-002');
  });

  it('shows the short list footer', async () => {
    const h = TuiHarness.create([taskView('T-001', { status: 'running' })], { size: { columns: 120 } });
    harnesses.push(h);
    await h.start();

    expect(h.frame()).toContain(
      'x cancel  p pause  up/down move  enter open  / find  J/K reorder  m send  a approve  b back to stage  ? help'
    );

    expect(h.frame()).not.toContain('A all');
  });

  it('shows the whole divider hint in 120 columns while a task waits at a gate', async () => {
    const h = TuiHarness.create([taskView('T-001', { status: 'awaiting_gate' })], { size: { columns: 120 } });
    harnesses.push(h);
    await h.start();

    expect(h.footerRow()).toContain('? help  </>/= split  v');
  });

  it('esc closes the help overlay', async () => {
    const h = await started([taskView('T-001', { status: 'running' })]);

    await h.press('?');
    expect(h.frame()).toContain('In the task list');

    await h.press(KEYS.esc);

    expect(h.frame()).not.toContain('In the task list');
    expect(h.frame()).toContain('Task T-001');
  });

  it('esc cancels the r line input', async () => {
    const h = await started([taskView('T-001', { status: 'awaiting_gate' })]);

    await h.press('r');
    await h.type('abc');
    await h.press(KEYS.esc);

    expect(h.frame()).toContain('Cancelled.');
    expect(h.app.reply).not.toHaveBeenCalled();
  });

  it('esc in the list with nothing open changes nothing', async () => {
    const h = await started([taskView('T-001', { status: 'running' })]);
    const before = h.frame();

    await h.press(KEYS.esc);

    expect(h.frame()).toBe(before);
    await h.press('?');
    expect(h.frame()).toContain('In the task list');
  });

  it('quits on q', async () => {
    const h = await started([taskView('T-001', { status: 'running' })]);

    await h.press('q');
    const frames = h.frameCount();
    await h.press('?');

    expect(h.frameCount()).toBe(frames);
    expect(h.frame()).not.toContain('In the task list');
  });
});
