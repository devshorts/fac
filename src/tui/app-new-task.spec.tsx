import fs from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import type { NewTaskInput } from '../engine/engine-contracts.js';
import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';
import type { TerminalHandoff } from './editor-launch.js';
import { EMPTY_TITLE_ERROR } from './new-task-form.js';

const harnesses: TuiHarness[] = [];

class RecordingHandoff implements TerminalHandoff {
  readonly runs: (readonly string[])[] = [];

  constructor(private readonly saved: string) {}

  run(argv: readonly string[]): Promise<number> {
    this.runs.push(argv);
    fs.writeFileSync(argv[4] ?? '', this.saved);
    return Promise.resolve(0);
  }
}

async function started(handoff = new RecordingHandoff('')): Promise<TuiHarness> {
  const h = TuiHarness.create(
    [taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'ready', queueRank: 'a0' })],
    { handoff },
  );
  harnesses.push(h);
  await h.start();
  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach((h) => h.dispose());
});

function statusRow(h: TuiHarness): string {
  const rows = h.frame().split('\n');
  return rows[rows.length - 2] ?? '';
}

function footerRow(h: TuiHarness): string {
  return h.frame().split('\n').at(-1) ?? '';
}

/** Opens the form and types the title. */
async function enterTitle(h: TuiHarness, title: string): Promise<void> {
  await h.press('n');
  await h.type(title);
  await h.press(KEYS.enter);
  await h.waitFor((frame) => frame.includes(`Brief for "${title}":`));
}

/** From the size step: enter accepts the default size, then the start step's chosen option. */
async function finishDefaults(h: TuiHarness): Promise<void> {
  await h.waitFor((frame) => frame.includes('Size:'));
  await h.press(KEYS.enter);
  await h.waitFor((frame) => frame.includes('Start:'));
  await h.press(KEYS.enter);
}

function calls(h: TuiHarness): NewTaskInput[] {
  return h.app.newTask.mock.calls.map(([input]) => input);
}

describe('TUI new-task form', () => {
  it('n opens the title prompt without the editor', async () => {
    const handoff = new RecordingHandoff('');
    const h = await started(handoff);

    await h.press('n');

    await h.waitFor((frame) => frame.includes('New task title:'));
    expect(statusRow(h)).toContain('(enter for next, esc to cancel)');
    expect(footerRow(h)).toContain('enter next  esc cancel');
    expect(handoff.runs).toEqual([]);
  });

  it('creates one task with a one-line brief', async () => {
    const h = await started();

    await enterTitle(h, 'Add CSV export');
    expect(footerRow(h)).toContain('left/right choose  enter pick  esc cancel');
    await h.press(KEYS.enter);
    await h.type('Reports need CSV.');
    await h.press(KEYS.enter);
    await finishDefaults(h);

    await h.waitFor((frame) => frame.includes('Created T-003'));
    expect(calls(h)).toEqual([{ title: 'Add CSV export', brief: 'Reports need CSV.', after: [] }]);
  });

  it('uses $EDITOR for the brief', async () => {
    const h = await started(new RecordingHandoff('Long brief\n<!-- fac: x -->\n'));

    await enterTitle(h, 'Add CSV export');
    await h.press(KEYS.right, KEYS.enter);
    await finishDefaults(h);

    await h.waitFor((frame) => frame.includes('Created T-003'));
    expect(calls(h)).toEqual([{ title: 'Add CSV export', brief: 'Long brief', after: [] }]);
  });

  it('passes the chosen size and a tui hold', async () => {
    const h = await started();

    await enterTitle(h, 'Add CSV export');
    await h.press(KEYS.right, KEYS.right, KEYS.enter);
    await h.waitFor((frame) => frame.includes('Size:'));
    await h.press(KEYS.right, KEYS.enter);
    await h.waitFor((frame) => frame.includes('Start:'));
    await h.press(KEYS.right, KEYS.enter);

    await h.waitFor((frame) => frame.includes('Created T-003, size small; held: press p to start it.'));
    expect(calls(h)).toEqual([{ title: 'Add CSV export', brief: '', after: [], size: 'small', hold: { source: 'tui' } }]);
  });

  it('selects the new task and names it', async () => {
    const h = await started();

    await enterTitle(h, 'Add CSV export');
    await h.press(KEYS.right, KEYS.right, KEYS.enter);
    await finishDefaults(h);

    await h.waitFor((frame) => /T-003 {2}Add CSV export/.test(frame));
    expect(statusRow(h)).toContain('Created T-003');
    expect(h.styledFrame().styleOf('Created T-003')?.fg).not.toBe(PALETTE.red);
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
      if (key.length > 1 && !key.startsWith('\u001B')) await h.type(key);
      else await h.press(key);
    }
    await h.press(KEYS.esc);

    await h.waitFor((frame) => frame.includes('New task cancelled.'));
    expect(h.app.newTask).not.toHaveBeenCalled();
    expect(h.app.listTasks()).toHaveLength(2);
  });

  it('rejects an empty or blank title', async () => {
    const h = await started();

    await h.press('n');
    await h.waitFor((frame) => frame.includes('New task title:'));
    await h.press(KEYS.enter);
    await h.waitFor((frame) => frame.includes(EMPTY_TITLE_ERROR));
    await h.press(' ', ' ', ' ');
    await h.press(KEYS.enter);

    await h.waitFor((frame) => frame.includes(EMPTY_TITLE_ERROR) && frame.includes('New task title:'));
    expect(h.app.newTask).not.toHaveBeenCalled();
    expect(h.styledFrame().styleOf(EMPTY_TITLE_ERROR)?.fg).toBe(PALETTE.red);
  });

  it('shows a newTask error in red and keeps taking keys', async () => {
    const h = await started();
    h.app.newTask.mockImplementationOnce(() => {
      throw new Error('The base branch main has uncommitted changes.');
    });

    await enterTitle(h, 'Add CSV export');
    await h.press(KEYS.right, KEYS.right, KEYS.enter);
    await finishDefaults(h);

    await h.waitFor((frame) => frame.includes('The base branch main has uncommitted changes.'));
    expect(h.styledFrame().styleOf('The base branch main')?.fg).toBe(PALETTE.red);
    await h.press('?');
    await h.waitFor((frame) => frame.includes('In the new-task form'));
  });
});
