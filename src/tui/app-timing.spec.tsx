import { describe, expect, it, onTestFinished } from 'vitest';

import type { UiLayout } from './layout/layout-schema.js';

import { readFixture } from '../runners/testing/run-request-factory.js';
import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { pane, treeOf } from '../testing/layout-trees.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

/** The TUI over one claude run whose log stamps a 2.4s `Bash pnpm test` and two calls without a duration. */
async function timedTask(layout?: UiLayout): Promise<TuiHarness> {
  const run = agentRun('r1', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T10:00:00.000Z' });

  const h = TuiHarness.create([taskView('T-001', { status: 'running', runs: [run] })], {
    ...(layout === undefined ? {} : { layout }),
    size: { columns: 160, rows: 40 },
  });

  onTestFinished(() => {
    h.dispose();
  });

  h.app.parseLogsLikeRunners();
  h.writeRawRunLog('T-001', run, readFixture('claude-timed.ndjson'));
  await h.start();
  await h.press(KEYS.enter);

  return h;
}

function rowOf(frame: string, text: string): number {
  return frame.split('\n').findIndex(line => line.includes(text));
}

describe('the Timing tab', () => {
  it('lists tool calls longest first in the Timing tab', async () => {
    const h = await timedTask();

    await h.press('Z');

    const frame = h.frame();
    const strip = frame.split('\n').find(line => line.includes('Log')) ?? '';
    expect(strip.indexOf('Timing')).toBeGreaterThan(strip.indexOf('Log'));
    expect(frame).toContain('2.4s  build  Bash pnpm test');
    expect(rowOf(frame, 'Bash pnpm test')).toBeLessThan(rowOf(frame, 'Grep TODO'));
    expect(rowOf(frame, 'Grep TODO')).toBeLessThan(rowOf(frame, 'Read src/app.ts'));
    expect(frame).toContain('-  build  Read src/app.ts');
  });

  it('filters with / and clears with esc', async () => {
    const h = await timedTask();
    await h.press('Z', '/');

    await h.type('grep');

    expect(h.statusRow()).toContain('/ grep');
    expect(h.frame()).toContain('Grep TODO');
    expect(h.frame()).not.toContain('Bash pnpm test');

    await h.press(KEYS.enter, KEYS.esc);

    expect(h.frame()).toContain('Bash pnpm test');
    expect(h.frame()).toContain('Grep TODO');
  });

  it('says the layout has no Timing view', async () => {
    const h = await timedTask(treeOf(['Chat', pane('chat')], ['Log', pane('log')]));

    await h.press('Z');

    expect(h.statusRow()).toContain('The layout has no Timing view.');
  });
});
