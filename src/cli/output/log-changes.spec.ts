import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished } from 'vitest';

import { ManualTimerScheduler } from '../../testing/manual-timer-scheduler.js';
import { LogChanges } from './log-changes.js';

it.each(['state.yaml', 'runs/first.jsonl'])('wakes on a change to %s before the fallback timer', async file => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'fac-log-watch-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, 'runs'));
  const timers = new ManualTimerScheduler();
  const changes = new LogChanges(timers);

  onTestFinished(() => {
    changes.close();
  });

  const target = path.join(dir, file);
  await writeFile(target, 'initial');
  const next = changes.next([target]);
  await writeFile(path.join(dir, file), 'updated');

  expect(await next).toBe('changed');
  changes.close();
  expect(timers.pendingCount).toBe(0);
});

it('rescans if no change arrives and closes the watcher', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'fac-log-watch-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const timers = new ManualTimerScheduler();
  const changes = new LogChanges(timers);

  onTestFinished(() => {
    changes.close();
  });

  const next = changes.next([path.join(dir, 'missing')]);
  timers.advance(1000);

  expect(await next).toBe('rescan');
  expect(timers.pendingCount).toBe(0);
});

it('releases a waiter when the log follower closes', async () => {
  const timers = new ManualTimerScheduler();
  const changes = new LogChanges(timers);
  const next = changes.next([]);
  expect(() => changes.next([])).toThrow('already in progress');

  changes.close();

  expect(timers.pendingCount).toBe(0);
  expect(await next).toBe('rescan');
});
