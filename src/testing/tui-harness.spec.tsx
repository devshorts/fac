import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { taskView } from './fake-factory-app.js';
import { TuiHarness, type TuiHarnessOptions } from './tui-harness.js';

/** The harness on one paused task whose agent session is the program `false`, which exits 1 when really run. */
async function started(options?: TuiHarnessOptions): Promise<TuiHarness> {
  const h = TuiHarness.create([taskView('T-001', { status: 'paused' })], options);

  onTestFinished(() => {
    h.dispose();
  });

  h.app.resumeTarget.mockReturnValue({ argv: ['false'], cwd: '.', sessionName: 'fac T-001 plan (planner)' });
  await h.start();

  return h;
}

describe('TuiHarness', () => {
  it('passes a prop the harness does not name to App', async () => {
    const h = await started({ appProps: { dashboardUrl: () => 'http://127.0.0.1:4100/' } });

    expect(h.statusRow()).toContain('Web: http://127.0.0.1:4100/');
  });

  it('uses its defaults without app props', async () => {
    const setInterval = vi.spyOn(globalThis, 'setInterval');

    onTestFinished(() => {
      setInterval.mockRestore();
    });

    const h = await started();

    expect(setInterval.mock.calls.map(([, delay]) => delay)).toContain(60_000);
    expect(h.statusRow().trim()).toBe('');
    expect(h.footerRow()).toContain('m say');

    await h.press('o');
    expect(h.statusRow()).toContain('Session closed (exit 0).');
  });

  it('keeps a default when the prop is undefined', async () => {
    const h = await started({ appProps: { keyBindings: undefined, handoff: undefined } });

    expect(h.footerRow()).toContain('m say');

    await h.press('o');
    expect(h.statusRow()).toContain('Session closed (exit 0).');
  });
});
