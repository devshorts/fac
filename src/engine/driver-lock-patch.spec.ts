import { describe, expect, it } from 'vitest';

import { GhDriverHarness } from '../testing/gh-driver-harness.js';
import { patchUnderDriverLock } from './driver-lock-patch.js';

describe('patchUnderDriverLock', () => {
  it('saves the patched task and releases the lock', () => {
    const { h } = new GhDriverHarness();
    const task = h.newTask('Add login');

    const saved = patchUnderDriverLock(h.store, task.id, current => ({ ...current, title: 'New title' }));

    expect(saved).toBe(true);
    expect(h.task(task.id)).toEqual({ ...task, title: 'New title' });
    expect(h.store.isDriverAlive(task.id)).toBe(false);
  });

  it('does not call the patch while a driver holds the lock', () => {
    const { h } = new GhDriverHarness();
    const task = h.newTask();
    const lock = h.store.acquireLock(task.id);
    let calls = 0;

    const saved = patchUnderDriverLock(h.store, task.id, current => {
      calls += 1;

      return current;
    });

    lock?.release();

    expect(lock).toBeDefined();
    expect(saved).toBe(false);
    expect(calls).toBe(0);
  });

  it('saves nothing when the patch returns undefined', () => {
    const { h } = new GhDriverHarness();
    const task = h.newTask();

    expect(patchUnderDriverLock(h.store, task.id, () => undefined)).toBe(false);

    expect(h.task(task.id)).toEqual(task);
    expect(h.store.isDriverAlive(task.id)).toBe(false);
  });

  it('releases the lock when the patch throws', () => {
    const { h } = new GhDriverHarness();
    const task = h.newTask();

    const patching = () =>
      patchUnderDriverLock(h.store, task.id, () => {
        throw new Error('bad patch');
      });

    expect(patching).toThrow('bad patch');
    expect(h.store.isDriverAlive(task.id)).toBe(false);
  });
});
