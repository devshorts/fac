import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const GRAPH_FOOTER = 'up/down scroll  left/right tab  esc close';
/** Where the wheel is turned: inside the overlay. */
const INSIDE = { x: 5, y: 4 };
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

describe('TUI graph overlay', () => {
  it('g shows the workflow tree and esc closes it', async () => {
    const h = await started([taskView('T-001', { status: 'ready' })]);

    await h.press('g');

    expect(h.frame()).toContain('workflow: 3 stages');
    expect(h.frame()).toMatch(/\u251c\u2500\u2500 plan\s+planner \(claude\)\s+gate auto/);
    expect(h.frame()).toContain(GRAPH_FOOTER);
    expect(h.frame()).not.toContain('lines 1-');

    await h.press(KEYS.esc);

    expect(h.frame()).not.toContain(GRAPH_FOOTER);
    expect(h.frame()).toContain('Task T-001');
  });

  it('right switches to the files tab, left back, esc closes', async () => {
    const h = await started([taskView('T-001', { status: 'ready' })]);

    await h.press('g', KEYS.right);

    expect(h.frame()).toContain('By stage');
    expect(h.frame()).toContain('design.md');
    expect(h.frame()).not.toContain('workflow: 3 stages');

    await h.press(KEYS.left);

    expect(h.frame()).toContain('workflow: 3 stages');

    await h.press(KEYS.esc);

    expect(h.frame()).not.toContain(GRAPH_FOOTER);
  });

  it('g always opens on the workflow tab', async () => {
    const h = await started([taskView('T-001', { status: 'ready' })]);

    await h.press('g', 'l', KEYS.esc, 'g');

    expect(h.frame()).toContain('workflow: 3 stages');
  });

  it('ignores other keys while open', async () => {
    const h = await started([taskView('T-001', { status: 'ready' })]);

    await h.press('g', 'q', 'n', KEYS.down, 'j');

    expect(h.frame()).toContain(GRAPH_FOOTER);
    expect(h.frame()).toContain('workflow: 3 stages');
  });

  it('scrolls a tree taller than the overlay and shows where it sits', async () => {
    const h = await started([taskView('T-001', { status: 'ready' })], 8);

    await h.press('g');

    expect(h.frame()).toContain('lines 1-2 of 4');

    await h.press(KEYS.down, KEYS.down, KEYS.down);

    expect(h.frame()).toContain('lines 3-4 of 4');
    expect(h.frame()).not.toContain('workflow: 3 stages');
  });

  it('scrolls with the wheel and stops at both ends', async () => {
    const h = await started([taskView('T-001', { status: 'ready' })], 8);
    await h.press('g');

    await h.wheel('down', INSIDE);
    expect(h.frame()).toContain('lines 3-4 of 4');

    await h.wheel('down', INSIDE);
    expect(h.frame()).toContain('lines 3-4 of 4');

    await h.wheel('up', INSIDE);
    expect(h.frame()).toContain('lines 1-2 of 4');

    await h.wheel('up', INSIDE);
    expect(h.frame()).toContain('lines 1-2 of 4');
  });

  it('lists g and the graph keys in the ? overlay and g in the list footer', async () => {
    const h = await started([taskView('T-001', { status: 'ready' })]);
    await h.resize({ columns: 160, rows: 159 });

    expect(h.frame()).toContain('b back to stage  ? help  </>/= split  v task graph  g graph');

    await h.press('?');

    expect(h.frame()).toMatch(/g\s+Show the workflow graph/);
    expect(h.frame()).toContain('In the graph');
    expect(h.frame()).toContain('Scroll the graph down');
    expect(h.frame()).toMatch(/left\/right\/h\/l\s+Switch between the workflow and files tabs/);
  });
});
