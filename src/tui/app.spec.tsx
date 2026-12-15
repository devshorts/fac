import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { KEY_BINDINGS } from './key-bindings.js';

const harnesses: TuiHarness[] = [];

async function started(views: TaskView[]): Promise<TuiHarness> {
  const h = TuiHarness.create(views);
  harnesses.push(h);
  await h.start();
  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach((h) => h.dispose());
});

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

  it("shows each task's size in the list and the selected task's size in the detail pane", async () => {
    const h = await started([
      taskView('T-001', { status: 'running', size: { value: 'small', source: 'given' } }),
      taskView('T-002', { status: 'running' }),
    ]);
    const lines = h.frame().split('\n');

    expect(lines.find((line) => line.includes('T-001') && line.includes('Task T-001'))).toMatch(/T-001\s+small\s+running/);
    expect(lines.find((line) => line.includes('T-002') && line.includes('Task T-002'))).toMatch(/T-002\s+-\s+running/);
    expect(h.frame()).toMatch(/size\s+small \(set by --size\)/);
  });

  it('shows the task note in the detail pane', async () => {
    const h = await started([taskView('T-001', { status: 'awaiting_gate', note: 'Approving merges PR #3.' })]);

    expect(h.frame()).toContain('Approving merges PR #3.');
  });

  it('sends a one-line reply typed after r', async () => {
    const h = await started([taskView('T-001', { status: 'awaiting_gate' })]);

    await h.press('r');
    await h.type('use the cache');
    await h.press(KEYS.enter);

    expect(h.app.reply).toHaveBeenCalledWith('T-001', 'use the cache');
  });

  it('shows every key binding in the ? overlay', async () => {
    const h = await started([taskView('T-001', { status: 'running' })]);

    await h.press('?');
    const frame = h.frame();

    for (const binding of KEY_BINDINGS) {
      expect(frame).toContain(binding.key);
      expect(frame).toContain(binding.description);
    }
  });

  it('A toggles done tasks and a does not', async () => {
    const h = await started([taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'done' })]);

    await h.press('a');
    expect(h.frame()).not.toContain('T-002');
    expect(h.frame()).toContain('T-001 has no gate to approve (running).');

    await h.press('A');
    expect(h.frame()).toContain('T-002');
  });

  it('shows the short list footer', async () => {
    const h = await started([taskView('T-001', { status: 'running' })]);

    expect(h.frame()).toContain('up/down move  enter open  a approve  t talk  g graph  ? help');
    expect(h.frame()).not.toContain('A all');
  });

  it('esc closes the help overlay', async () => {
    const h = await started([taskView('T-001', { status: 'running' })]);

    await h.press('?', KEYS.esc);

    expect(h.frame()).not.toContain('Press esc or any key to close.');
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
    expect(h.frame()).toContain('Press esc or any key to close.');
  });

  it('quits on q', async () => {
    const h = await started([taskView('T-001', { status: 'running' })]);

    await h.press('q');
    const frames = h.frameCount();
    await h.press('?');

    expect(h.frameCount()).toBe(frames);
    expect(h.frame()).not.toContain('Press esc or any key to close.');
  });
});
