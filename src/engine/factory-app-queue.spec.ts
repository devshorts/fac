import { afterEach, describe, expect, it } from 'vitest';

import type { DriverLock } from '../tasks/task-store.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { FactoryError } from './errors.js';

const harnesses: DriverHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach((created) => created.dispose());
});

function harness(maxParallel: number): DriverHarness {
  const created = DriverHarness.create({
    workflow: { maxParallel, stages: [{ name: 'ship', description: 'Ship', run: 'true' }] },
    personas: [],
  });
  harnesses.push(created);
  return created;
}

function lock(h: DriverHarness, taskId: string): DriverLock {
  const held = h.store.acquireLock(taskId);
  if (held === undefined) throw new Error(`could not lock ${taskId}`);
  return held;
}

describe('FactoryApp queue', () => {
  it('starts the queued task when the running one rests', async () => {
    const h = harness(1);
    const running = h.newTask('Running');
    const runningLock = lock(h, running.id);

    const created = h.app.newTask({ title: 'X', brief: '', after: [] });
    runningLock.release();

    expect(created.started).toBe(false);
    expect(h.starter.started).toEqual([]);

    const rested = await h.app.drive(running.id);

    expect(rested.status).toBe('done');
    expect(h.starter.started).toEqual([created.task.id]);
  });

  it('starts a new task at once when a slot is free', () => {
    const h = harness(1);

    const created = h.app.newTask({ title: 'X', brief: '', after: [] });

    expect(created.started).toBe(true);
    expect(h.starter.started).toEqual([created.task.id]);
  });

  it('never auto-starts a held task until it is released', () => {
    const h = harness(3);
    const held = h.app.newTask({ title: 'X', brief: '', hold: { source: 'skill', reason: 'waits for design' }, after: [] });

    expect(h.app.startQueued()).toEqual([]);
    expect(h.app.queue()[0]?.hold).toEqual({ source: 'skill', reason: 'waits for design' });

    h.app.setHold(held.task.id, undefined);

    expect(h.starter.started).toEqual([held.task.id]);
  });

  it('keeps a task with an unfinished dependency queued, and starts it once the dependency is done', async () => {
    const h = harness(3);
    const dependency = h.newTask('Dependency');

    const waiting = h.app.newTask({ title: 'X', brief: '', after: [dependency.id] });

    expect(waiting.started).toBe(false);
    expect(h.app.queue().find((entry) => entry.view.task.id === waiting.task.id)?.waitsFor).toEqual([dependency.id]);

    await h.app.drive(dependency.id);

    expect(h.starter.started).toEqual([waiting.task.id]);
  });

  it('rejects an unknown dependency before creating anything', () => {
    const h = harness(3);

    expect(() => h.app.newTask({ title: 'X', brief: '', after: ['T-009'] })).toThrow(FactoryError);
    expect(() => h.app.newTask({ title: 'X', brief: '', after: ['T-009'] })).toThrow('T-009 does not exist.');
    expect(h.store.list()).toEqual([]);
  });

  it('resume starts a held queued task at once, ignoring maxParallel', () => {
    const h = harness(1);
    const running = h.newTask('Running');
    const runningLock = lock(h, running.id);
    const held = h.newTask('Held');

    h.app.resume(held.id);
    runningLock.release();

    expect(h.starter.started).toEqual([held.id]);
  });

  it('applies the start policy after a move', () => {
    const h = harness(1);
    const first = h.newTask('First');
    const second = h.newTask('Second');
    h.app.setHold(first.id, undefined);
    h.starter.started.splice(0);
    const firstLock = lock(h, first.id);
    h.app.setHold(second.id, undefined);

    expect(h.starter.started).toEqual([]);
    firstLock.release();

    h.app.moveQueued(second.id, { kind: 'top' });

    expect(h.app.queue().map((entry) => entry.view.task.id)).toEqual([second.id, first.id]);
    expect(h.starter.started).toEqual([second.id]);
  });

  it('records who paused a task and why', async () => {
    const h = harness(3);
    const task = h.newTask();

    h.app.pause(task.id, { source: 'skill', reason: 'waits for T-011' });
    const rested = await h.drive(task.id);

    expect(h.store.readInbox(task.id, 0).events).toEqual([
      expect.objectContaining({ type: 'pause', source: 'skill', reason: 'waits for T-011' }),
    ]);
    expect(rested.note).toBe('paused by skill: waits for T-011');
  });
});
