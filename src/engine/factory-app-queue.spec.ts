import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';
import type { DriverLock } from '../tasks/task-store.js';

import { objectContaining } from '../testing/asymmetric-matchers.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import { FactoryError } from './errors.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  vi.restoreAllMocks();

  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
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
  if (held === undefined) {
    throw new Error(`could not lock ${taskId}`);
  }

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

    const outcome = await h.driveApp(running.id);

    expect(outcome).toEqual({ task: objectContaining({ status: 'done' }) });
    expect(h.starter.started).toEqual([created.task.id]);
  });

  it('starts nothing at a rest while live drivers with unreadable state fill every slot', async () => {
    const h = harness(3);
    const resting = h.newTask('Resting');
    const readable = h.newTask('Readable');
    const unreadable = ['Newer 1', 'Newer 2', 'Newer 3'].map(title => h.newTask(title));
    [readable, ...unreadable].forEach(task => lock(h, task.id));
    ['Next 1', 'Next 2'].forEach(title => h.app.newTask({ title, brief: '', after: [] }));

    unreadable.forEach(task => {
      h.addUnknownStateField(task.id);
    });

    const outcome = await h.driveApp(resting.id);

    expect(outcome).toEqual({ task: objectContaining({ status: 'done' }) });
    expect(h.starter.started).toEqual([]);
  });

  it('reports a failed start without failing the drive', async () => {
    const h = harness(1);
    const running = h.newTask('Running');
    h.app.setHold(h.newTask('Next').id, undefined);
    h.starter.failWith = new Error('spawn EAGAIN');

    const outcome = await h.driveApp(running.id);

    expect(outcome.task.status).toBe('done');
    expect(outcome.startFailure).toBe('spawn EAGAIN');
  });

  it('starts nothing after a drive that a signal interrupted', async () => {
    const h = DriverHarness.create({
      workflow: { maxParallel: 1, stages: [{ name: 'build', description: 'Build', persona: 'builder' }] },
      personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
    });

    harnesses.push(h);
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    const running = h.newTask('Running');
    const next = h.newTask('Next');
    h.app.setHold(next.id, undefined);
    h.starter.started.splice(0);
    h.runner.enqueue({ turns: [{ text: 'Working.', during: () => void process.emit('SIGTERM') }] });

    await h.driveApp(running.id);

    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledWith(130);
    });

    expect(h.task(running.id).status).toBe('paused');
    expect(h.starter.started).toEqual([]);
  });

  it('starts a new task at once when a slot is free', () => {
    const h = harness(1);

    const created = h.app.newTask({ title: 'X', brief: '', after: [] });

    expect(created.started).toBe(true);
    expect(h.starter.started).toEqual([created.task.id]);
  });

  it('never auto-starts a held task until it is released', () => {
    const h = harness(3);

    const held = h.app.newTask({
      title: 'X',
      brief: '',
      hold: { source: 'skill', reason: 'waits for design' },
      after: [],
    });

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
    expect(h.app.queue().find(entry => entry.view.task.id === waiting.task.id)?.waitsFor).toEqual([dependency.id]);

    await h.driveApp(dependency.id);

    expect(h.starter.started).toEqual([waiting.task.id]);
  });

  it('gives queued views their children', () => {
    const h = harness(3);
    const parent = h.newTask('Parent');
    const part = { title: 'Part', brief: '', after: [], parent: parent.id, hold: { source: 'cli' as const } };
    const child = h.app.newTask(part).task;

    expect(h.app.queue().map(({ view }) => [view.task.id, view.children])).toEqual([
      [parent.id, [child.id]],
      [child.id, []],
    ]);
  });

  it.each<Pick<TaskState, 'note' | 'status'>>([
    { status: 'ready' },
    { status: 'running' },
    { status: 'awaiting_gate', note: 'waiting for approval' },
    { status: 'paused', note: 'paused by user' },
    { status: 'blocked', note: 'reviewer verdict FAIL' },
    { status: 'failed', note: 'exited with code 2' },
  ])('changes only dependsOn of a started task that is $status', patch => {
    const h = harness(3);
    const dependency = h.newTask('Dependency').id;
    const created = h.newTask('Started');
    const runs = [EngineFixtures.run({ stage: 'ship', startedAt: h.at() })];
    const before = h.store.save({ ...created, ...patch, runs });

    expect(h.app.addDependency(created.id, dependency)).toEqual([]);
    expect(h.task(created.id)).toEqual({ ...before, dependsOn: [dependency] });

    expect(h.app.removeDependency(created.id, dependency)).toEqual([]);
    expect(h.task(created.id)).toEqual(before);

    expect(h.starter.started).toEqual([]);
    expect(h.app.inboxEvents(created.id)).toEqual([]);
  });

  it('starts a queued task once its last open dependency is removed', () => {
    const h = harness(3);
    const dependency = h.newTask('Dependency').id;
    const waiting = h.app.newTask({ title: 'Waiting', brief: '', after: [dependency] }).task.id;
    expect(h.starter.started).toEqual([]);

    expect(h.app.removeDependency(waiting, dependency)).toEqual([waiting]);

    expect(h.starter.started).toEqual([waiting]);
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

    expect(h.app.queue().map(entry => entry.view.task.id)).toEqual([second.id, first.id]);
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
