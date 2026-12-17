import { afterEach, describe, expect, it } from 'vitest';

import type { NewTaskInput } from '../engine/engine-contracts.js';

import { taskView } from '../testing/fake-factory-app.js';
import { SavingEditorHandoff } from '../testing/saving-editor-handoff.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import { EMPTY_TITLE_ERROR } from './new-task-form.js';

const NARROW = { columns: 80 };
const LONG_TITLE = 'Resize the dashboard panes by dragging the divider with the mouse';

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

/** Opens the form and types the title. */
async function enterTitle(h: TuiHarness, title: string): Promise<void> {
  await h.press('n');
  await h.type(title);
  await h.press(KEYS.enter);
  await h.waitFor(() => h.statusRow().includes('Brief:'));
}

/** From the size step: enter accepts the default size, then the start step's chosen option. */
async function finishDefaults(h: TuiHarness): Promise<void> {
  await h.waitFor(frame => frame.includes('Size:'));
  await h.press(KEYS.enter);
  await h.waitFor(frame => frame.includes('Start:'));
  await h.press(KEYS.enter);
}

function calls(h: TuiHarness): NewTaskInput[] {
  return h.app.newTask.mock.calls.map(([input]) => input);
}

describe('TUI new-task form', () => {
  it('n opens the title prompt without the editor', async () => {
    const handoff = new SavingEditorHandoff('');
    const h = await started(handoff);

    await h.press('n');

    await h.waitFor(frame => frame.includes('New task title:'));
    expect(h.statusRow()).toContain('(enter for next, esc to cancel)');
    expect(h.footerRow()).toContain('enter next  esc cancel');
    expect(handoff.runs).toEqual([]);
  });

  it('creates one task with a one-line brief', async () => {
    const h = await started();

    await enterTitle(h, 'Add CSV export');
    expect(h.footerRow()).toContain('left/right choose  enter pick  esc cancel');
    await h.press(KEYS.enter);
    await h.type('Reports need CSV.');
    await h.press(KEYS.enter);
    await finishDefaults(h);

    await h.waitFor(frame => frame.includes('Created T-003'));
    expect(calls(h)).toEqual([{ title: 'Add CSV export', brief: 'Reports need CSV.', after: [] }]);
  });

  it('uses $EDITOR for the brief', async () => {
    const h = await started(new SavingEditorHandoff('Long brief\n<!-- fac: x -->\n'));

    await enterTitle(h, 'Add CSV export');
    await h.press(KEYS.right, KEYS.enter);
    await finishDefaults(h);

    await h.waitFor(frame => frame.includes('Created T-003'));
    expect(calls(h)).toEqual([{ title: 'Add CSV export', brief: 'Long brief', after: [] }]);
  });

  it('passes the chosen size and a tui hold', async () => {
    const h = await started();

    await enterTitle(h, 'Add CSV export');
    await h.press(KEYS.right, KEYS.right, KEYS.enter);
    await h.waitFor(frame => frame.includes('Size:'));
    await h.press(KEYS.right, KEYS.enter);
    await h.waitFor(frame => frame.includes('Start:'));
    await h.press(KEYS.right, KEYS.enter);

    await h.waitFor(frame => frame.includes('Created T-003, size small; held: press p to start it.'));

    expect(calls(h)).toEqual([
      { title: 'Add CSV export', brief: '', after: [], size: 'small', hold: { source: 'tui' } },
    ]);
  });

  it('selects the new task and names it', async () => {
    const h = await started();

    await enterTitle(h, 'Add CSV export');
    await h.press(KEYS.right, KEYS.right, KEYS.enter);
    await finishDefaults(h);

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
    expect(h.footerRow()).toContain('m message');

    await enterTitle(h, 'Add CSV export');
    await h.press(KEYS.right, KEYS.right, KEYS.enter);
    await finishDefaults(h);
    await h.waitFor(() => h.selectedTaskId() === 'T-003');
    h.app.replaceView(taskView('T-003', { status: 'running' }));

    await h.waitFor(frame => /T-003 .*running/.test(frame));
    expect(h.footerRow()).toContain('m message');
  });

  it.each([
    { step: 'title', keys: [] },
    { step: 'brief choice', keys: ['Add CSV', KEYS.enter] },
    { step: 'one-line brief', keys: ['Add CSV', KEYS.enter, KEYS.enter] },
    { step: 'size', keys: ['Add CSV', KEYS.enter, KEYS.right, KEYS.right, KEYS.enter] },
    { step: 'start', keys: ['Add CSV', KEYS.enter, KEYS.right, KEYS.right, KEYS.enter, KEYS.enter] },
  ])('esc at the $step step creates nothing', async ({ keys }) => {
    const h = await started();

    await h.press('n');

    for (const key of keys) {
      if (key.length > 1 && !key.startsWith('\u001B')) {
        await h.type(key);
      } else {
        await h.press(key);
      }
    }
    await h.press(KEYS.esc);

    await h.waitFor(frame => frame.includes('New task cancelled.'));
    expect(h.app.newTask).not.toHaveBeenCalled();
    expect(h.app.listTasks()).toHaveLength(2);
  });

  it('rejects an empty or blank title', async () => {
    const h = await started();

    await h.press('n');
    await h.waitFor(frame => frame.includes('New task title:'));
    await h.press(KEYS.enter);
    await h.waitFor(frame => frame.includes(EMPTY_TITLE_ERROR));
    await h.press(' ', ' ', ' ');
    await h.press(KEYS.enter);

    await h.waitFor(frame => frame.includes(EMPTY_TITLE_ERROR) && frame.includes('New task title:'));
    expect(h.app.newTask).not.toHaveBeenCalled();
    expect(h.styledFrame().styleOf(EMPTY_TITLE_ERROR)?.fg).toBe(PALETTE.red);
  });

  it('shows the title retyped after an empty submit at 80 columns', async () => {
    const h = await started(new SavingEditorHandoff(''), { size: NARROW });
    await h.press('n');
    await h.waitFor(frame => frame.includes('New task title:'));
    await h.press(KEYS.enter);
    await h.waitFor(frame => frame.includes(EMPTY_TITLE_ERROR));

    await h.type('Add CSV export to the reports');

    expect(h.statusRow()).toContain(`${EMPTY_TITLE_ERROR} New task title: Add CSV export to the reports`);
  });

  it('clears the typed spaces after a blank title', async () => {
    const h = await started();
    await h.press('n');
    await h.waitFor(frame => frame.includes('New task title:'));
    await h.press(' ', ' ', ' ', KEYS.enter);
    await h.waitFor(frame => frame.includes(EMPTY_TITLE_ERROR));

    await h.type('Add CSV');

    expect(h.statusRow()).toContain('New task title: Add CSV');
  });

  it('shows every brief option and the typed brief under a long title at 80 columns', async () => {
    const h = await started(new SavingEditorHandoff(''), { size: NARROW });

    await enterTitle(h, LONG_TITLE);
    expect(h.statusRow()).toContain('[one line]  $EDITOR  no brief');
    await h.press(KEYS.enter);
    await h.type('Drag the divider to resize.');

    expect(h.statusRow()).toContain('Drag the divider to resize.');
  });

  it('keeps every brief option beside the empty editor error at 80 columns', async () => {
    const h = await started(new SavingEditorHandoff(''), { size: NARROW });

    await enterTitle(h, LONG_TITLE);
    await h.press(KEYS.right, KEYS.enter);

    await h.waitFor(frame => frame.includes('The editor brief was empty: pick again.'));
    expect(h.statusRow()).toContain('one line  [$EDITOR]  no brief');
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

    await enterTitle(h, 'Add CSV export');
    await h.press(KEYS.right, KEYS.right, KEYS.enter);
    await finishDefaults(h);
    await h.waitFor(() => h.selectedTaskId() === 'T-003');
    await h.press('f');

    expect(handoff.runs.at(-1)?.at(-1)).toMatch(/T-003.*brief\.md$/);
  });

  it('shows a newTask error in red and keeps taking keys', async () => {
    const h = await started();

    h.app.newTask.mockImplementationOnce(() => {
      throw new Error('The base branch main has uncommitted changes.');
    });

    await enterTitle(h, 'Add CSV export');
    await h.press(KEYS.right, KEYS.right, KEYS.enter);
    await finishDefaults(h);

    await h.waitFor(frame => frame.includes('The base branch main has uncommitted changes.'));
    expect(h.styledFrame().styleOf('The base branch main')?.fg).toBe(PALETTE.red);
    await h.press('?');
    await h.waitFor(frame => frame.includes('In the task list: queue'));
  });
});
