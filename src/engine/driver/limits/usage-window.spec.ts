import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';

import { FactoryPaths } from '../../../paths/factory-paths.js';
import { ManualTimerScheduler } from '../../../testing/manual-timer-scheduler.js';
import { SettableClockEnv } from '../../../testing/settable-clock-env.js';
import { UsageWindow } from './usage-window.js';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-window-'));

  onTestFinished(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  return { paths: new FactoryPaths(root), timers: new ManualTimerScheduler(), env: new SettableClockEnv(new Date(0)) };
}

it('shares the latest reset across drivers and keeps other runners available', async () => {
  const deps = setup();
  const channel = { control: () => 'continue' as const };
  const report = vi.fn();
  const first = new UsageWindow(deps, 'claude');
  first.recordReset(2000);
  first.recordReset(1000);

  const waiting = new UsageWindow(deps, 'claude').wait(channel, report);

  expect(report).toHaveBeenCalledExactlyOnceWith('claude usage limit reached. Retrying at 1970-01-01T00:00:02.000Z.');
  await expect(new UsageWindow(deps, 'ollama').wait(channel, report)).resolves.toBe(true);
  deps.env.setNow(new Date(2000));
  deps.timers.advance(1000);
  await expect(waiting).resolves.toBe(true);
  expect(first.recordReset(2000)).toBe(false);
});

it('honors stop while waiting', async () => {
  const deps = setup();
  const window = new UsageWindow(deps, 'claude');
  window.recordReset(2000);

  await expect(window.wait({ control: () => 'stop' }, vi.fn())).resolves.toBe(false);
});

it('rejects invalid reset dates without retrying', () => {
  const window = new UsageWindow(setup(), 'claude');

  expect(window.recordReset(9_000_000_000_000_000)).toBe(false);
  expect(window.recordReset(Number.NaN)).toBe(false);
});

it('recovers a reset lock left by a dead driver', () => {
  const deps = setup();
  const isPidAlive = vi.fn(() => false);
  const window = new UsageWindow({ ...deps, pid: 2, isPidAlive }, 'claude');
  fs.mkdirSync(deps.paths.tasksDir, { recursive: true });

  fs.writeFileSync(
    `${deps.paths.usageResetFile('claude')}.lock`,
    JSON.stringify({ pid: 1, startedAt: deps.env.now().toISOString() })
  );

  expect(window.recordReset(2000)).toBe(true);
  expect(isPidAlive).toHaveBeenCalledWith(1);
});
