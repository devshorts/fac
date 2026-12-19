import { afterEach, describe, expect, it } from 'vitest';

import type { NewTaskInput } from '../engine/engine-contracts.js';

import { taskView } from '../testing/fake-factory-app.js';
import { SavingEditorHandoff } from '../testing/saving-editor-handoff.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { EMPTY_BRIEF_ERROR } from './new-task-form.js';

const CTRL_B = '\u0002';

const harnesses: TuiHarness[] = [];

async function started(
  handoff = new SavingEditorHandoff(''),
  options: Pick<TuiHarnessOptions, 'appProps' | 'size'> = {}
): Promise<TuiHarness> {
  const h = TuiHarness.create(
    [taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'ready', queueRank: 'a0' })],
    { size: options.size, appProps: { handoff, ...options.appProps } }
  );

  harnesses.push(h);
  await h.start();

  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

/** Opens the form, types the text and submits it. */
async function createTask(h: TuiHarness, text: string): Promise<void> {
  await h.press('n');
  await h.type(text);
  await h.press(KEYS.enter);
}

function calls(h: TuiHarness): NewTaskInput[] {
  return h.app.newTask.mock.calls.map(([input]) => input);
}

describe('TUI new-task form', () => {
  it('n opens one text input without the editor', async () => {
    const handoff = new SavingEditorHandoff('');
    const h = await started(handoff);

    await h.press('n');

    await h.waitFor(frame => frame.includes('New task'));
    expect(h.statusRow()).toContain('(enter to create, esc to cancel)');
    expect(h.footerRow()).toContain('enter create  ctrl+b brainstorm first  esc cancel');
    expect(handoff.runs).toEqual([]);
  });

  it('n opens one text input and enter creates the task', async () => {
    const h = await started();
    const frames: string[] = [];

    await h.press('n');
    frames.push(h.frame());
    await h.type('Add CSV export');
    frames.push(h.frame());
    await h.press(KEYS.enter);

    await h.waitFor(frame => frame.includes('Created T-003; queued until a slot is free.'));
    expect(calls(h)).toEqual([{ brief: 'Add CSV export', after: [] }]);
    expect(frames.join('\n')).not.toMatch(/Size:|Brief:|Start:/);
  });

  it('ctrl+b starts the task in brainstorm mode', async () => {
    const h = await started();
    await h.press('n');
    await h.type('Add CSV export');

    await h.press(CTRL_B);
    await h.waitFor(() => h.statusRow().includes('New task, brainstorm first'));
    await h.press(KEYS.enter);

    await h.waitFor(() => h.statusRow().includes('Brainstorm mode on for T-003.'));
    expect(calls(h)).toEqual([{ brief: 'Add CSV export', after: [], brainstorm: true }]);
  });

  it('ctrl+b twice leaves brainstorm mode off', async () => {
    const h = await started();
    await h.press('n');
    await h.type('Add CSV export');

    await h.press(CTRL_B, CTRL_B);
    await h.press(KEYS.enter);

    await h.waitFor(frame => frame.includes('Created T-003'));
    expect(calls(h)).toEqual([{ brief: 'Add CSV export', after: [] }]);
  });

  it('shows pasted line breaks as rows of the card', async () => {
    const h = await started();
    await h.press('n');

    await h.press('first row\nsecond row');

    await h.waitFor(frame => frame.includes('second row'));
    const rows = h.frame().split('\n');
    const first = rows.findIndex(row => row.includes('first row'));
    expect(rows[first + 1]).toContain('second row');
  });

  it('selects the new task and names it', async () => {
    const h = await started();

    await createTask(h, 'Add CSV export');

    await h.waitFor(() => h.selectedTaskId() === 'T-003');
    expect(h.statusRow()).toContain('Created T-003');
    expect(h.styledFrame().styleOf('Created T-003')?.fg).not.toBe(PALETTE.red);
  });

  it('leaves the keys on the list when the new task starts after a prompt lost its task', async () => {
    const h = await started(undefined, { appProps: { pollMs: 20 } });
    await h.press('m');
    expect(h.footerRow()).toContain('esc leave prompt');
    h.app.replaceView(taskView('T-001', { status: 'awaiting_tasks' }));
    await h.waitForReload();
    expect(h.footerRow()).toContain('esc use the list keys');
    await h.press(KEYS.esc);
    expect(h.footerRow()).toContain('m message');

    await createTask(h, 'Add CSV export');
    await h.waitFor(() => h.selectedTaskId() === 'T-003');
    h.app.replaceView(taskView('T-003', { status: 'running' }));

    await h.waitFor(frame => /T-003 .*running/.test(frame));
    expect(h.footerRow()).toContain('m message');
  });

  it.each([
    { name: 'empty', text: '' },
    { name: 'typed', text: 'Add CSV' },
  ])('esc on $name text creates nothing', async ({ text }) => {
    const h = await started();
    await h.press('n');
    if (text !== '') {
      await h.type(text);
    }

    await h.press(KEYS.esc);

    await h.waitFor(frame => frame.includes('New task cancelled.'));
    expect(h.app.newTask).not.toHaveBeenCalled();
    expect(h.app.listTasks()).toHaveLength(2);
  });

  it('rejects empty or blank text and stays in the form', async () => {
    const h = await started();

    await h.press('n');
    await h.press(KEYS.enter);
    await h.waitFor(frame => frame.includes(EMPTY_BRIEF_ERROR));
    await h.press(' ', ' ', ' ');
    await h.press(KEYS.enter);

    await h.waitFor(frame => frame.includes(EMPTY_BRIEF_ERROR) && frame.includes('New task'));
    expect(h.app.newTask).not.toHaveBeenCalled();
    expect(h.styledFrame().styleOf(EMPTY_BRIEF_ERROR)?.fg).toBe(PALETTE.red);
    await h.type('Add CSV');
    await h.press(KEYS.enter);
    await h.waitFor(frame => frame.includes('Created T-003'));
    expect(calls(h)).toEqual([{ brief: 'Add CSV', after: [] }]);
  });

  it('opens the first file of the new task with f after another file was opened', async () => {
    const handoff = new SavingEditorHandoff('');
    const h = await started(handoff);

    ['T-001', 'T-003'].forEach(id => {
      ['brief.md', 'plan.md'].forEach(name => {
        h.writeTaskFile(id, name, 'x');
      });
    });

    await h.press(KEYS.down, KEYS.up, 'f');
    expect(handoff.runs.at(-1)?.at(-1)).toMatch(/T-001.*brief\.md$/);

    await createTask(h, 'Add CSV export');
    await h.waitFor(() => h.selectedTaskId() === 'T-003');
    await h.press('f');

    expect(handoff.runs.at(-1)?.at(-1)).toMatch(/T-003.*brief\.md$/);
  });

  it('keeps the typed text in the form when newTask fails, and enter retries', async () => {
    const h = await started();

    h.app.newTask.mockImplementationOnce(() => {
      throw new Error('The base branch main has uncommitted changes.');
    });

    await createTask(h, 'Add CSV export');
    await h.waitFor(frame => frame.includes('The base branch main has uncommitted changes.'));
    const failed = h.frame();
    const errorStyle = h.styledFrame().styleOf('The base branch main')?.fg;
    await h.press(KEYS.enter);

    expect(failed).toContain('New task');
    expect(failed).toContain('Add CSV export');
    expect(errorStyle).toBe(PALETTE.red);
    await h.waitFor(frame => frame.includes('Created T-003'));

    expect(calls(h)).toEqual([
      { brief: 'Add CSV export', after: [] },
      { brief: 'Add CSV export', after: [] },
    ]);

    expect(h.frame()).not.toContain('New task');
    await h.press('n');
    await h.waitFor(frame => frame.includes('What should the task do?'));
  });

  it('keeps brainstorm mode on in the form after newTask fails', async () => {
    const h = await started();

    h.app.newTask.mockImplementationOnce(() => {
      throw new Error('The base branch main has uncommitted changes.');
    });

    await h.press('n');
    await h.type('Add CSV export');
    await h.press(CTRL_B);
    await h.waitFor(() => h.statusRow().includes('New task, brainstorm first'));

    await h.press(KEYS.enter);
    await h.waitFor(frame => frame.includes('uncommitted changes'));
    await h.press(KEYS.enter);

    await h.waitFor(() => h.statusRow().includes('Brainstorm mode on for T-003.'));
    expect(calls(h).at(-1)).toEqual({ brief: 'Add CSV export', after: [], brainstorm: true });
  });
});
