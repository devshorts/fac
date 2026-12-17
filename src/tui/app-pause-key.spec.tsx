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

const RESUMABLE: readonly { name: string; task: TaskViewOptions; key: string; keyName: string }[] = [
  { name: 'paused', task: { status: 'paused' }, key: 'p', keyName: 'p' },
  { name: 'stale', task: { status: 'running', stale: true }, key: 'p', keyName: 'p' },
  { name: 'blocked', task: { status: 'blocked' }, key: CTRL_P, keyName: 'ctrl+p' },
  { name: 'failed', task: { status: 'failed' }, key: CTRL_P, keyName: 'ctrl+p' },
];

describe('resuming the selected task from the list', () => {
  it.each(RESUMABLE)('names the key and resumes a $name task reached with the arrows', async entry => {
    const h = await movedOnto(entry.task);
    expect(h.footerRow()).toContain(`${entry.keyName} resume`);

    await h.press(entry.key);

    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-002');
    expect(h.app.pause).not.toHaveBeenCalled();
    expect(h.statusRow()).toContain('Resumed T-002.');
    expect(h.tabCue()).toBeUndefined();
  });

  it.each(['paused', 'blocked', 'failed'] as const)('resumes a %s task selected at launch with p', async status => {
    const h = await started([taskView('T-001', { status })]);
    expect(h.footerRow()).toContain('p resume');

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

describe('the pause key in the dashboard footer', () => {
  it.each<{ name: string; task: TaskViewOptions; label: string }>([
    { name: 'running', task: { status: 'running' }, label: 'p pause' },
    { name: 'queued', task: { status: 'ready' }, label: 'p start' },
    { name: 'held', task: { status: 'ready', hold: { source: 'cli' } }, label: 'p start' },
    { name: 'starting', task: { status: 'ready', driverAlive: true }, label: 'p pause' },
    { name: 'waiting', task: { status: 'awaiting_tasks', waitsFor: ['T-009'] }, label: 'p pause' },
    { name: 'no longer waiting', task: { status: 'awaiting_tasks' }, label: 'p resume' },
  ])('says "$label" for a $name task', async ({ task, label }) => {
    const h = await started([taskView('T-001', task)]);

    expect(h.footerRow()).toContain(label);
  });

  it.each(['awaiting_gate', 'done', 'cancelled'] as const)('is absent for a %s task', async status => {
    const h = await started([taskView('T-001', { status })]);

    await h.press('A');

    expect(h.selectedTaskId()).toBe('T-001');
    expect(h.footerRow()).toContain('enter open');
    expect(h.footerRow()).not.toMatch(/pause|resume|start/);
  });

  it('is absent with no task', async () => {
    const h = await started([]);

    expect(h.footerRow()).not.toMatch(/pause|resume|start/);
  });

  it('shows the remapped key in the list and in the prompt', async () => {
    const keyBindings = customKeys({ dashboard: { pause: ['ctrl+o'] }, prompt: { pause: ['ctrl+r'] } });
    const h = await movedOnto({ status: 'blocked' }, { ...SMALL, appProps: { keyBindings } });
    expect(h.footerRow()).toContain('ctrl+r resume');

    await h.press(KEYS.esc);
    expect(h.footerRow()).toContain('ctrl+o resume');

    await h.press('m', CTRL_R);
    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-002');
  });
});
