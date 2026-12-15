import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const CLOSE_HINT = 'up/down scroll, esc close';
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

describe('TUI graph overlay', () => {
  it('g shows the workflow tree and esc closes it', async () => {
    const h = await started([taskView('T-001', { status: 'ready' })]);

    await h.press('g');

    expect(h.frame()).toContain('workflow: 3 stages');
    expect(h.frame()).toMatch(/\+-- plan\s+planner \(claude\)\s+gate auto/);
    expect(h.frame()).toContain(CLOSE_HINT);
    expect(h.frame()).not.toContain('lines 1-');

    await h.press(KEYS.esc);

    expect(h.frame()).not.toContain(CLOSE_HINT);
    expect(h.frame()).toContain('Task T-001');
  });

  it('ignores other keys while open', async () => {
    const h = await started([taskView('T-001', { status: 'ready' })]);

    await h.press('g', 'q', 'n', KEYS.down, 'j');

    expect(h.frame()).toContain(CLOSE_HINT);
    expect(h.frame()).toContain('workflow: 3 stages');
  });

  it('lists g and the graph keys in the ? overlay and g in the list footer', async () => {
    const h = await started([taskView('T-001', { status: 'ready' })]);

    expect(h.frame()).toContain('t talk  g graph  ? help');

    await h.press('?');

    expect(h.frame()).toMatch(/g\s+Show the workflow graph \(esc closes it\)/);
    expect(h.frame()).toContain('In the graph');
    expect(h.frame()).toContain('Scroll the graph down');
  });
});
