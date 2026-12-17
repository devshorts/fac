import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { customKeys } from '../testing/key-overrides.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';

const CTRL_P = '\u0010';
const CTRL_R = '\u0012';
const SMALL: TuiHarnessOptions = { size: { columns: 80, rows: 24 } };

async function started(views: TaskView[], options: TuiHarnessOptions = SMALL): Promise<TuiHarness> {
  const h = TuiHarness.create(views, options);

  onTestFinished(() => {
    h.dispose();
  });

  await h.start();

  return h;
}

/** The list with T-002 selected by the arrow keys, as a person reaches it. */
async function movedOnto(task: TaskViewOptions, options: TuiHarnessOptions = SMALL): Promise<TuiHarness> {
  const h = await started([taskView('T-001', { status: 'running' }), taskView('T-002', task)], options);

  await h.press(KEYS.down);
  if (h.selectedTaskId() !== 'T-002') {
    await h.press(KEYS.up);
  }
  expect(h.selectedTaskId()).toBe('T-002');

  return h;
}

const RESUMABLE: readonly { name: string; task: TaskViewOptions; key: string }[] = [
  { name: 'paused', task: { status: 'paused' }, key: 'p' },
  { name: 'stale', task: { status: 'running', stale: true }, key: 'p' },
  { name: 'blocked', task: { status: 'blocked' }, key: CTRL_P },
  { name: 'failed', task: { status: 'failed' }, key: CTRL_P },
];

describe('resuming the selected task from the list', () => {
  it.each(RESUMABLE)('resumes a $name task reached with the arrows', async entry => {
    const h = await movedOnto(entry.task);

    await h.press(entry.key);

    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-002');
    expect(h.app.pause).not.toHaveBeenCalled();
    expect(h.statusRow()).toContain('Resumed T-002.');
    expect(h.tabCue()).toBeUndefined();
  });

  it.each(['paused', 'blocked', 'failed'] as const)('resumes a %s task selected at launch with p', async status => {
    const h = await started([taskView('T-001', { status })]);

    await h.press('p');

    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-001');
    expect(h.statusRow()).toContain('Resumed T-001.');
  });

  it('keeps the draft unsent and returns the keys to the list', async () => {
    const h = await movedOnto({ status: 'blocked' });
    await h.type('try again');

    await h.press(CTRL_P);

    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-002');
    expect(h.app.say).not.toHaveBeenCalled();
    expect(h.frame()).toContain('try again');
    expect(h.footerRow()).not.toContain('leave prompt');
  });

  it('shows the error and keeps the prompt when the resume fails', async () => {
    const h = await movedOnto({ status: 'blocked' });

    h.app.resume.mockImplementation(() => {
      throw new Error('driver refused');
    });

    await h.press(CTRL_P);

    expect(h.statusRow()).toContain('driver refused');
    expect(h.footerRow()).toContain('leave prompt');
  });
});

describe('the pause key in the footer of the prompt', () => {
  it('says what it does to the selected task', async () => {
    const h = await started([taskView('T-001', { status: 'running' })]);

    await h.press('m');

    expect(h.footerRow()).toContain('ctrl+p pause');
  });

  it('is absent for a task that waits at a gate', async () => {
    const h = await started([taskView('T-001', { status: 'awaiting_gate' })]);

    await h.press('m');

    expect(h.footerRow()).toContain('leave prompt');
    expect(h.footerRow()).not.toMatch(/pause|resume|start/);
  });

  it('shows the remapped key', async () => {
    const keyBindings = customKeys({ prompt: { pause: ['ctrl+r'] } });
    const h = await movedOnto({ status: 'blocked' }, { ...SMALL, appProps: { keyBindings } });
    expect(h.footerRow()).toContain('ctrl+r resume');

    await h.press(CTRL_R);
    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-002');
  });
});
