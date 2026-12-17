import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

async function started(views: TaskView[], options: { rows?: number; pollMs?: number } = {}): Promise<TuiHarness> {
  const { rows = 40, pollMs } = options;
  const h = TuiHarness.create(views, { size: { rows }, appProps: { pollMs } });

  onTestFinished(() => {
    h.dispose();
  });

  await h.start();

  return h;
}

const BLOCKED_AT_DESIGN = [taskView('T-001', { status: 'blocked', stage: 'design' })];
const PICKER_FOOTER = 'left/right stage  enter resume  esc cancel';
const PROMPT_FOOTER = 'esc leave prompt';

/** Moves the selection onto the task, so a blocked one takes the prompt focus. */
async function selectByKeys(h: TuiHarness, taskId: string): Promise<void> {
  await h.press(KEYS.down);
  if (h.selectedTaskId() !== taskId) {
    await h.press(KEYS.up);
  }

  expect(h.selectedTaskId()).toBe(taskId);
}

describe('resuming from an earlier stage', () => {
  it('b opens the stage picker with the stages the task can go back to', async () => {
    const h = await started(BLOCKED_AT_DESIGN);

    await h.press('b');

    expect(h.frame()).toMatch(/Resume T-001 from:\s+plan {2}synthesize {2}design/);
    expect(h.frame()).toContain(PICKER_FOOTER);
    expect(h.app.resume).not.toHaveBeenCalled();
  });

  it('enter right after b resumes from the current stage', async () => {
    const h = await started(BLOCKED_AT_DESIGN);

    await h.press('b', KEYS.enter);

    expect(h.app.resume).toHaveBeenCalledWith('T-001', { from: 'design' });
    expect(h.frame()).toContain('Resumed T-001 from design.');
    expect(h.frame()).not.toContain(PICKER_FOOTER);
  });

  it('b then enter in quick succession resumes from the current stage', async () => {
    const h = await started(BLOCKED_AT_DESIGN);

    await h.pressRapidly('b', KEYS.enter);

    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-001', { from: 'design' });
    expect(h.frame()).not.toContain(PICKER_FOOTER);
  });

  it('left moves the highlight back and stops at the first stage', async () => {
    const h = await started(BLOCKED_AT_DESIGN);

    await h.press('b', KEYS.left, 'h', KEYS.left, KEYS.enter);

    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-001', { from: 'plan' });
  });

  it('right stops at the last stage', async () => {
    const h = await started(BLOCKED_AT_DESIGN);

    await h.press('b', KEYS.left, KEYS.right, 'l', KEYS.enter);

    expect(h.app.resume).toHaveBeenCalledWith('T-001', { from: 'design' });
  });

  it('esc closes the picker and resumes nothing', async () => {
    const h = await started(BLOCKED_AT_DESIGN);

    await h.press('b', KEYS.esc);

    expect(h.app.resume).not.toHaveBeenCalled();
    expect(h.frame()).toContain('Cancelled.');
    expect(h.frame()).not.toContain('Resume T-001 from:');
  });

  it('ignores other keys while the picker is open', async () => {
    const h = await started(BLOCKED_AT_DESIGN);

    await h.press('b', 'q', 'p');

    expect(h.frame()).toContain('Resume T-001 from:');
    expect(h.app.pause).not.toHaveBeenCalled();
    expect(h.app.resume).not.toHaveBeenCalled();
  });

  it('ignores the mouse while open', async () => {
    const h = await started(['T-001', 'T-002'].map(id => taskView(id, { status: 'paused', stage: 'design' })));
    const listed = h.frame().split('\n');
    const y = listed.findIndex(row => row.includes('T-002'));
    const second = { x: listed[y]?.indexOf('T-002') ?? 0, y };
    expect(h.selectedTaskId()).toBe('T-001');

    await h.press('b');
    await h.click(second);
    await h.wheel('down', second);

    expect(h.frame()).toContain(PICKER_FOOTER);
    expect(h.selectedTaskId()).toBe('T-001');

    await h.press(KEYS.esc);

    expect(h.frame()).not.toContain(PICKER_FOOTER);
    expect(h.selectedTaskId()).toBe('T-001');
  });

  it('keeps the keys when the dashboard prompt becomes available', async () => {
    const views = [
      taskView('T-001', { status: 'running', stage: 'design' }),
      taskView('T-002', { status: 'blocked', stage: 'design' }),
    ];

    const h = await started(views, { pollMs: 20 });
    await selectByKeys(h, 'T-002');
    expect(h.footerRow()).toContain(PROMPT_FOOTER);

    h.app.replaceView(taskView('T-002', { status: 'paused', stage: 'design' }));
    await h.waitForReload();
    await h.press('b');
    expect(h.footerRow()).toContain(PICKER_FOOTER);

    h.app.replaceView(taskView('T-002', { status: 'blocked', stage: 'design' }));
    await h.waitForReload();
    expect(h.footerRow()).not.toContain(PROMPT_FOOTER);

    await h.press(KEYS.left, KEYS.enter);

    expect(h.app.resume).toHaveBeenCalledExactlyOnceWith('T-002', { from: 'synthesize' });
  });

  it('shows the error in the status line when resume throws', async () => {
    const h = await started(BLOCKED_AT_DESIGN);

    h.app.resume.mockImplementation(() => {
      throw new Error('T-001 has a running driver; wait for it to rest or run `fac stop T-001` first.');
    });

    await h.press('b', KEYS.enter);

    expect(h.frame()).toContain('T-001 has a running driver');
    expect(h.frame()).not.toContain(PICKER_FOOTER);
  });

  it('b on a task that is not paused, blocked or failed opens no picker', async () => {
    const h = await started([taskView('T-001', { status: 'ready', stage: 'design' })]);

    await h.press('b');

    expect(h.frame()).toContain('T-001 is ready; b resumes only a paused, blocked or failed task.');
    expect(h.frame()).not.toContain('Resume T-001 from:');
  });

  it('lists the picker keys in the ? overlay', async () => {
    const h = await started(BLOCKED_AT_DESIGN, { rows: 127 });

    await h.press('?');

    expect(h.frame()).toContain('In the stage picker');
    expect(h.frame()).toMatch(/b\s+Resume a paused\/blocked\/failed task from an earlier stage/);
  });
});
