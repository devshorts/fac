import { setImmediate } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import type { CancelPreview } from '../engine/engine-contracts.js';

import { taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { customKeys } from '../testing/key-overrides.js';
import { ManualTimerScheduler } from '../testing/manual-timer-scheduler.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { CANCEL_ARM_MS } from './cancel-confirm.js';

const harnesses: TuiHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

const PREVIEW: CancelPreview = { taskId: 'T-001', worktree: true, branch: true, pullRequest: 23 };
const NOTICE = 'Press x again to cancel T-001 (removes worktree, branch, closes PR #23)';

async function started(timers = new ManualTimerScheduler()): Promise<{ h: TuiHarness; timers: ManualTimerScheduler }> {
  const h = TuiHarness.create([taskView('T-001', { status: 'paused' }), taskView('T-002', { status: 'paused' })], {
    appProps: { timers },
  });

  harnesses.push(h);
  h.app.previewCancel.mockResolvedValue(PREVIEW);
  await h.start();

  return { h, timers };
}

/** Holds the next preview until the returned function is called, as a slow gh would. */
function holdPreview(h: TuiHarness): () => Promise<void> {
  let release = (): void => undefined;

  const held = new Promise<CancelPreview>(resolve => {
    release = () => {
      resolve(PREVIEW);
    };
  });

  h.app.previewCancel.mockReturnValueOnce(held);

  return async () => {
    release();
    await setImmediate();
  };
}

describe('cancelling a task with x', () => {
  it('the first x names what will be removed and changes nothing', async () => {
    const { h } = await started();

    await h.press('x');

    expect(h.frame()).toContain(NOTICE);
    expect(h.app.previewCancel).toHaveBeenCalledWith('T-001');
    expect(h.app.cancel).not.toHaveBeenCalled();
  });

  it('a second x cancels the task', async () => {
    const { h } = await started();

    await h.press('x', 'x');

    expect(h.app.cancel).toHaveBeenCalledTimes(1);
    expect(h.app.cancel).toHaveBeenCalledWith('T-001', { source: 'tui' });
    expect(h.frame()).toContain('Cancelled T-001.');
  });

  it.each([
    ['j', 'j'],
    ['esc', KEYS.esc],
  ])('%s disarms without acting on the key', async (_name, key) => {
    const { h } = await started();

    await h.press('x', key);

    expect(h.frame()).not.toContain(NOTICE);
    expect(h.frame()).toContain('Cancel of T-001 aborted.');
    expect(h.app.cancel).not.toHaveBeenCalled();
    await h.press('x');
    expect(h.app.previewCancel).toHaveBeenLastCalledWith('T-001');
  });

  it.each([
    ['j', 'j'],
    ['esc', KEYS.esc],
  ])('%s pressed before the notice aborts the cancel without acting on the key', async (_name, key) => {
    const { h, timers } = await started();
    const finishPreview = holdPreview(h);
    const scheduledBefore = timers.scheduledCount;

    await h.press('x', key);
    await finishPreview();

    expect(timers.scheduledCount).toBe(scheduledBefore);
    expect(h.frame()).toContain('Cancel of T-001 aborted.');
    expect(h.selectedTaskId()).toBe('T-001');
    await h.press('x');
    expect(h.frame()).toContain(NOTICE);
    expect(h.app.cancel).not.toHaveBeenCalled();
  });

  it('a second esc clears the aborted text', async () => {
    const { h } = await started();

    await h.press('x', KEYS.esc);
    expect(h.statusRow()).toContain('Cancel of T-001 aborted.');
    await h.press(KEYS.esc);

    expect(h.statusRow().trim()).toBe('');
  });

  it('esc in a prompt focused by a click aborts the armed cancel', async () => {
    const h = TuiHarness.create([taskView('T-001', { status: 'blocked' }), taskView('T-002', { status: 'blocked' })]);
    harnesses.push(h);
    h.app.previewCancel.mockResolvedValue(PREVIEW);
    await h.start();

    const row = h.styledFrame().rowOf('T-002');

    await h.press('x');
    await h.click({ x: 5, y: row });
    expect(h.statusRow()).toContain(NOTICE);
    expect(h.footerRow()).toContain('esc leave prompt');
    await h.press(KEYS.esc);

    expect(h.statusRow()).toContain('Cancel of T-001 aborted.');
    expect(h.footerRow()).toContain('m send');
    await h.press('x');
    expect(h.app.cancel).not.toHaveBeenCalled();
  });

  it('a second x before the notice still only arms the cancel', async () => {
    const { h } = await started();
    const finishPreview = holdPreview(h);

    await h.press('x', 'x');
    await finishPreview();

    await h.waitFor(frame => frame.includes(NOTICE));
    expect(h.app.cancel).not.toHaveBeenCalled();
  });

  it('acts on the next key after a failed preview', async () => {
    const { h } = await started();
    h.app.previewCancel.mockRejectedValueOnce(new Error('Cannot cancel T-001: it is done.'));

    await h.press('x');
    expect(h.frame()).toContain('Cannot cancel T-001: it is done.');
    await h.press('j');

    expect(h.selectedTaskId()).toBe('T-002');
  });

  it('disarms after the timeout, and a later x arms again', async () => {
    const { h, timers } = await started();

    await h.press('x');
    timers.advance(CANCEL_ARM_MS - 1);
    expect(h.frame()).toContain(NOTICE);
    timers.advance(1);

    await h.waitFor(frame => !frame.includes(NOTICE));
    await h.press('x');
    expect(h.frame()).toContain(NOTICE);
    expect(h.app.cancel).not.toHaveBeenCalled();
  });

  it('arms from the task view too', async () => {
    const { h } = await started();

    await h.press(KEYS.enter, 'x');

    expect(h.frame()).toContain(NOTICE);
  });

  it('types x while the dashboard prompt has focus, and cancels once it is left', async () => {
    const h = TuiHarness.create([taskView('T-001', { status: 'blocked' })]);
    harnesses.push(h);
    await h.start();

    await h.press('m', 'x', 'x');
    expect(h.app.previewCancel).not.toHaveBeenCalled();

    await h.press(KEYS.esc, 'x', 'x');
    expect(h.app.cancel).toHaveBeenCalledWith('T-001', { source: 'tui' });
  });
});

describe('the cancel key in the dashboard footer', () => {
  async function dashboardWith(task: TaskViewOptions, options: TuiHarnessOptions = {}): Promise<TuiHarness> {
    const h = TuiHarness.create([taskView('T-001', task)], options);
    harnesses.push(h);
    await h.start();

    return h;
  }

  it.each<{ name: string; task: TaskViewOptions }>([
    { name: 'queued', task: { status: 'ready' } },
    { name: 'held', task: { status: 'ready', hold: { source: 'cli' } } },
    { name: 'running', task: { status: 'running' } },
    { name: 'waiting', task: { status: 'awaiting_gate' } },
    { name: 'paused', task: { status: 'paused' } },
    { name: 'blocked', task: { status: 'blocked' } },
    { name: 'failed', task: { status: 'failed' } },
  ])('shows for a $name task', async ({ task }) => {
    const h = await dashboardWith(task);

    expect(h.footerRow()).toContain('x cancel');
  });

  it.each(['done', 'cancelled'] as const)('is absent for a %s task', async status => {
    const h = await dashboardWith({ status });

    await h.press('A');

    expect(h.selectedTaskId()).toBe('T-001');
    expect(h.footerRow()).toContain('enter open');
    expect(h.footerRow()).not.toContain('x cancel');
  });

  it('is absent with no task', async () => {
    const h = TuiHarness.create([]);
    harnesses.push(h);
    await h.start();

    expect(h.footerRow()).not.toContain('x cancel');
  });

  it('stays in a narrow footer that cuts other keys', async () => {
    const h = await dashboardWith({ status: 'ready' }, { size: { columns: 30 } });

    expect(h.footerRow()).toContain('x cancel');
    expect(h.footerRow()).not.toContain('find');
  });

  it('shows the remapped key', async () => {
    const keyBindings = customKeys({ dashboard: { 'cancel-task': ['ctrl+x'] } });
    const h = await dashboardWith({ status: 'ready' }, { appProps: { keyBindings } });

    expect(h.footerRow()).toContain('ctrl+x cancel');
  });

  it('is absent from the task view', async () => {
    const h = await dashboardWith({ status: 'ready' });

    await h.press(KEYS.enter);

    expect(h.footerRow()).toContain('esc back');
    expect(h.footerRow()).not.toContain('x cancel');
  });
});
