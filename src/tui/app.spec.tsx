import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { MOUSE_NOTE } from './help-overlay.js';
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

  it('sends a one-line reply typed after r', async () => {
    const h = await started([taskView('T-001', { status: 'awaiting_gate' })]);

    await h.press('r');
    await h.type('use the cache');
    await h.press(KEYS.enter);

    expect(h.app.reply).toHaveBeenCalledWith('T-001', 'use the cache');
  });

  it('shows every key binding in the ? overlay, scrolling with j', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const h = await started([taskView('T-001', { status: 'running' })]);

    await h.press('?');
    const seen = [h.frame()];
    for (let press = 0; press < 80 && !seen.at(-1)?.includes(MOUSE_NOTE); press += 1) {
      await h.press('j');
      seen.push(h.frame());
    }
    const text = seen.join('\n');

    for (const binding of KEY_BINDINGS) {
      expect(text).toContain(binding.key);
      expect(text).toContain(binding.description);
    }
    expect(text).toContain(MOUSE_NOTE);
    expect(h.frame().split('\n')).toHaveLength(40);
    expect(errors.mock.calls.filter((call) => String(call[0]).includes('same key'))).toEqual([]);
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

  it('shows the short list footer', async () => {
    const h = await started([taskView('T-001', { status: 'running' })]);

    expect(h.frame()).toContain('up/down move  enter open  a approve  t talk  ? help');
    expect(h.frame()).not.toContain('A all');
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
