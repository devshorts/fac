import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const harnesses: TuiHarness[] = [];

async function started(views: TaskView[], rows = 40): Promise<TuiHarness> {
  const h = TuiHarness.create(views, { size: { rows } });
  harnesses.push(h);
  await h.start();

  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

const BLOCKED_AT_DESIGN = [taskView('T-001', { status: 'blocked', stage: 'design' })];
const PICKER_FOOTER = 'left/right stage  enter resume  esc cancel';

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
    const h = await started(BLOCKED_AT_DESIGN, 127);

    await h.press('?');

    expect(h.frame()).toContain('In the stage picker');
    expect(h.frame()).toMatch(/b\s+Resume a paused\/blocked\/failed task from an earlier stage/);
  });
});
