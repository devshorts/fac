import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TaskState, TaskStatus } from '../../tasks/task-state.js';
import type { StartOutcome } from '../engine-contracts.js';

import { objectContaining } from '../../testing/asymmetric-matchers.js';
import { DriverHarness } from '../../testing/driver-harness.js';
import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { GateFixture } from '../../testing/gate-fixture.js';
import { ManualTimerScheduler } from '../../testing/manual-timer-scheduler.js';
import { StackedTasks } from '../../testing/stacked-tasks.js';
import { FactoryError } from '../errors.js';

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

describe('FactoryApp queue', () => {
  it('starts the queued task when the running one rests', async () => {
    const h = harness(1);
    const running = h.newTask('Running');
    const runningLock = h.lock(running.id);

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
    [readable, ...unreadable].forEach(task => h.lock(task.id));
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
    const child = h.newPart(parent.id, 'Part');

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

  it('resume releases a held queued task that keeps its place while every slot is taken', () => {
    const h = harness(1);
    const running = h.newTask('Running');
    const runningLock = h.lock(running.id);
    const held = h.newTask('Held');

    const outcome = h.app.resume(held.id);

    expect(outcome).toBe('waits');
    expect(h.task(held.id).hold).toBeUndefined();
    expect(h.starter.started).toEqual([]);

    runningLock.release();

    expect(h.app.startQueued()).toEqual([held.id]);
  });

  it('resume of a queued task waits for the tasks ahead of it', () => {
    const h = harness(1);
    const ahead = h.newTask('Ahead');
    const behind = h.newTask('Behind');
    h.app.setHold(ahead.id, undefined);
    h.starter.started.splice(0);

    const waits = h.app.resume(behind.id);

    expect(waits).toBe('waits');
    expect(h.starter.started).toEqual([ahead.id]);

    h.setStatus(ahead.id, 'done');

    const started = h.app.resume(behind.id);

    expect(started).toBe('started');
    expect(h.starter.started).toEqual([ahead.id, behind.id]);
  });

  it('applies the start policy after a move', () => {
    const h = harness(1);
    const first = h.newTask('First');
    const second = h.newTask('Second');
    h.app.setHold(first.id, undefined);
    h.starter.started.splice(0);
    const firstLock = h.lock(first.id);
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

describe('FactoryApp.startWhenReleased', () => {
  const POLL_MS = 10_000;
  const LAND = { name: 'land', description: 'Land', run: 'true', waitForConflicts: true };

  /** A repo where `conflicted` has an open conflict and `held` waits for it. */
  class HeldFixture {
    readonly timers = new ManualTimerScheduler();
    readonly h = DriverHarness.create({ workflow: { stages: [LAND] }, personas: [], timers: this.timers });
    readonly conflicted = this.h.newTask('Conflicted').id;
    readonly held = this.h.newTask('Held').id;

    constructor() {
      harnesses.push(this.h);
      const since = this.h.at();
      this.h.store.save({ ...this.h.task(this.conflicted), openConflict: { stage: 'land', since } });
      this.h.store.save({ ...this.h.task(this.held), status: 'awaiting_tasks', heldSince: since });
    }
  }

  it('starts a held task once it is released', async () => {
    const f = new HeldFixture();
    const watching = f.h.app.startWhenReleased(f.held);

    f.timers.advance(POLL_MS);

    await vi.waitFor(() => {
      expect(f.timers.scheduledCount).toBe(2);
    });

    expect(f.h.starter.started).toEqual([]);

    f.h.setStatus(f.conflicted, 'paused');
    f.timers.advance(POLL_MS);
    await watching;

    expect(f.h.starter.started).toEqual([f.held]);
    expect(f.timers.pendingCount).toBe(0);
  });

  it('starts an earlier held task whose own watcher is gone', async () => {
    const f = new HeldFixture();
    const later = f.h.newTask('Later').id;
    f.h.store.save({ ...f.h.task(later), status: 'awaiting_tasks', heldSince: f.h.at() });
    const watching = f.h.app.startWhenReleased(later);

    f.h.setStatus(f.conflicted, 'paused');
    f.timers.advance(POLL_MS);

    await vi.waitFor(() => {
      expect(f.h.starter.started).toEqual([f.held]);
    });

    f.h.setStatus(f.held, 'done');
    f.timers.advance(POLL_MS);
    await watching;

    expect(f.h.starter.started).toEqual([f.held, later]);
  });

  it('starts a held task whose hold ends while the start policy runs', async () => {
    const f = new HeldFixture();
    const startQueued = f.h.app.startQueued.bind(f.h.app);

    vi.spyOn(f.h.app, 'startQueued').mockImplementationOnce(() => {
      const started = startQueued();
      f.h.setStatus(f.conflicted, 'paused');

      return started;
    });

    const watching = f.h.app.startWhenReleased(f.held);
    f.timers.advance(POLL_MS);
    await watching;

    expect(f.h.starter.started).toEqual([f.held]);
    expect(f.timers.pendingCount).toBe(0);
  });

  it('starts a held task whose hold ended before the first look', async () => {
    const f = new HeldFixture();
    f.h.setStatus(f.conflicted, 'paused');

    await f.h.app.startWhenReleased(f.held);

    expect(f.h.starter.started).toEqual([f.held]);
    expect(f.timers.scheduledCount).toBe(0);
  });

  it('returns at once and starts nothing for a task that is not held', async () => {
    const f = new HeldFixture();

    await f.h.app.startWhenReleased(f.conflicted);

    expect(f.timers.scheduledCount).toBe(0);
    expect(f.h.starter.started).toEqual([]);
  });

  it('stops watching a deleted task and one whose driver is alive', async () => {
    const f = new HeldFixture();
    f.h.lock(f.held);

    await f.h.app.startWhenReleased(f.held);
    await f.h.app.startWhenReleased('T-404');

    expect(f.timers.scheduledCount).toBe(0);
  });

  it('refuses to resume a held task', () => {
    const f = new HeldFixture();

    expect(() => {
      f.h.app.resume(f.held);
    }).toThrow(`${f.held} waits for ${f.conflicted} to merge its conflict fix; it goes on by itself.`);

    expect(f.h.starter.started).toEqual([]);
  });
});

interface PublishingTasks {
  h: DriverHarness;
  first: string;
  second: string;
  startedDuringCi: () => string;
}

describe('FactoryApp queue with a sibling below', () => {
  /** A split task whose second part waits, unheld, for a first part that is about to publish its branch. */
  function openPublishing(): PublishingTasks {
    const h = DriverHarness.create({
      workflow: {
        stages: [
          { name: 'pr', description: 'Publish', run: 'true', publishesBranch: true },
          { name: 'ci', description: 'Watch', persona: 'watcher' },
        ],
      },
      personas: [{ name: 'watcher', description: 'Watches', prompt: 'You watch.' }],
    });

    harnesses.push(h);
    const parent = h.newTask('Parent').id;
    const part = { brief: '', parent, hold: { source: 'cli' as const } };
    const first = h.app.newTask({ ...part, title: 'First', after: [] }).task.id;
    const second = h.app.newTask({ ...part, title: 'Second', after: [first], hold: undefined }).task.id;
    let started = '';
    const during = () => void (started = h.starter.started.join());
    h.runner.enqueue({ turns: [{ text: 'Green.', during }] });

    return { h, first, second, startedDuringCi: () => started };
  }

  it('starts the sibling as soon as the publishing stage passes', async () => {
    const { h, first, second, startedDuringCi } = openPublishing();

    await h.driveApp(first);

    expect(startedDuringCi()).toBe(second);
  });

  it('logs a failed start and goes on', async () => {
    const { h, first } = openPublishing();
    h.starter.failWith = new Error('spawn EAGAIN');

    const outcome = await h.driveApp(first);

    expect(outcome.task.status).toBe('done');
    expect(h.taskFile(first, 'driver.log')).toContain('could not start queued tasks: spawn EAGAIN');
  });

  it('starts a released task whose sibling is published but not done', async () => {
    const stacked = await StackedTasks.create();

    expect(stacked.h.app.setHold(stacked.above.id, undefined)).toEqual([stacked.above.id]);
  });
});

type GateAction = (h: DriverHarness, taskId: string) => StartOutcome;

const GATE_ACTIONS: readonly { name: string; act: GateAction }[] = [
  { name: 'answer', act: (h, id) => h.app.answer(id, { answers: { store: 'Redis' } }, 'cli').outcome },
  { name: 'approve', act: (h, id) => h.app.approve(id, 'cli') },
  { name: 'reply', act: (h, id) => h.app.reply(id, 'Use the cache.', 'cli') },
];

describe('FactoryApp gate answers and resumes under maxParallel', () => {
  function gateHarness(maxParallel: number): DriverHarness {
    const created = GateFixture.harness({}, { maxParallel });
    harnesses.push(created);

    return created;
  }

  async function gatedTask(h: DriverHarness): Promise<TaskState> {
    return GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
  }

  /** A task at a gate and a second task whose live driver fills the only slot. */
  async function fullSlots(): Promise<{ h: DriverHarness; gated: TaskState; release: () => void }> {
    const h = gateHarness(1);
    const gated = await gatedTask(h);
    const lock = h.lock(h.newTask('Running').id);
    h.starter.started.splice(0);

    return {
      h,
      gated,
      release: () => {
        lock.release();
      },
    };
  }

  it.each(GATE_ACTIONS)('$name at a gate starts nothing while every slot is taken', async ({ act }) => {
    const { h, gated } = await fullSlots();
    const cursor = h.task(gated.id).inboxCursor;

    const outcome = act(h, gated.id);

    expect(outcome).toBe('waits');
    expect(h.starter.started).toEqual([]);
    expect(h.store.readInbox(gated.id, cursor).events).toHaveLength(1);
    expect(h.app.getTask(gated.id)).toMatchObject({ waitsForSlot: true, needsYou: false, stale: false });
  });

  it.each(GATE_ACTIONS)('$name starts the driver at once with a free slot', async ({ act }) => {
    const h = gateHarness(1);
    const gated = await gatedTask(h);
    h.starter.started.splice(0);

    const outcome = act(h, gated.id);

    expect(outcome).toBe('started');
    expect(h.starter.started).toEqual([gated.id]);
    expect(h.starter.modes).toEqual(['if-slot-free']);
  });

  it('goes on with the answer once the running task rests', async () => {
    const { h, gated, release } = await fullSlots();
    h.app.reply(gated.id, 'Use the cache.', 'cli');
    release();

    const started = h.app.startQueued();
    h.runner.enqueue(GateFixture.synthRun({ 'gate.json': GateFixture.validGateFile() }));
    await h.driveApp(gated.id, 'if-slot-free');

    expect(started).toEqual([gated.id]);
    expect(h.app.getTask(gated.id).waitsForSlot).toBe(false);
    expect(h.runner.runs.at(-1)?.request.firstMessage).toContain('Use the cache.');
  });

  it.each<{ name: string; trigger: (h: DriverHarness, taskId: string) => void }>([
    { name: 'approve', trigger: (h, taskId) => h.app.approve(taskId, 'cli') },
    {
      name: 'resume',
      trigger: (h, taskId) => {
        h.setStatus(taskId, 'failed');
        h.app.resume(taskId);
      },
    },
  ])('never runs more than maxParallel tasks after $name', async ({ trigger }) => {
    const h = gateHarness(2);
    const gated = [await gatedTask(h), await gatedTask(h), await gatedTask(h)];
    let mostAlive = 0;

    const countAlive = (): void => {
      mostAlive = Math.max(mostAlive, h.store.taskIds().filter(id => h.store.isDriverAlive(id)).length);
    };

    const runsBefore = h.runner.runs.length;

    gated.forEach(task => {
      trigger(h, task.id);
    });

    gated.forEach(() => {
      h.runner.enqueue({ turns: [{ text: 'Built.', during: countAlive }] });
    });

    await Promise.all(gated.map(task => h.driveApp(task.id, 'if-slot-free')));

    expect(mostAlive).toBe(2);
    expect(h.runner.runs).toHaveLength(runsBefore + 2);
    expect(gated.filter(task => h.app.getTask(task.id).waitsForSlot)).toHaveLength(1);
  });

  it.each<TaskStatus>(['paused', 'blocked', 'failed', 'running'])(
    'resume of a %s task waits for a free slot',
    async status => {
      const { h, gated, release } = await fullSlots();
      h.setStatus(gated.id, status);

      const outcome = h.app.resume(gated.id);

      expect(outcome).toBe('waits');
      expect(h.starter.started).toEqual([]);
      expect(h.app.getTask(gated.id).waitsForSlot).toBe(true);

      release();

      expect(h.app.startQueued()).toEqual([gated.id]);
    }
  );

  it.each<{ name: string; options: { from?: string; text?: string } }>([
    { name: 'from a stage', options: { from: 'synthesize' } },
    { name: 'with text', options: { text: 'Try the cache.' } },
  ])('resume $name waits for a free slot', async ({ options }) => {
    const { h, gated } = await fullSlots();
    h.setStatus(gated.id, 'failed');

    const outcome = h.app.resume(gated.id, options);

    expect(outcome).toBe('waits');
    expect(h.starter.started).toEqual([]);
  });

  /** Approves the gate, or fails the task and resumes it, so that it waits for a slot. */
  function makeWait(h: DriverHarness, taskId: string, by: 'approve' | 'resume'): void {
    if (by === 'approve') {
      h.app.approve(taskId, 'cli');
    } else {
      h.setStatus(taskId, 'failed');
      h.app.resume(taskId);
    }
  }

  it.each<{ name: string; by: 'approve' | 'resume'; act: (h: DriverHarness, taskId: string) => unknown }>([
    { name: 'approve', by: 'approve', act: (h, id) => h.app.approve(id, 'cli') },
    { name: 'reply', by: 'approve', act: (h, id) => h.app.reply(id, 'Use Redis.', 'cli') },
    { name: 'done', by: 'approve', act: (h, id) => h.app.done(id, { source: 'cli', reason: 'Not needed.' }) },
    { name: 'resume with text', by: 'resume', act: (h, id) => h.app.resume(id, { text: 'Hurry.' }) },
    { name: 'resume from a stage', by: 'resume', act: (h, id) => h.app.resume(id, { from: 'synthesize' }) },
  ])('$name on a task that waits for a slot throws and writes nothing', async ({ by, act }) => {
    const { h, gated } = await fullSlots();
    makeWait(h, gated.id, by);
    const before = h.store.readInbox(gated.id, 0).nextCursor;

    await expect(Promise.resolve().then(() => act(h, gated.id))).rejects.toThrow(
      `${gated.id} was already answered or resumed and waits for a free slot`
    );

    expect(h.store.readInbox(gated.id, 0).nextCursor).toBe(before);
  });

  it('a plain resume of a task that waits for a slot writes nothing', async () => {
    const { h, gated } = await fullSlots();
    makeWait(h, gated.id, 'resume');
    const before = h.store.readInbox(gated.id, 0).nextCursor;

    const outcome = h.app.resume(gated.id);

    expect(outcome).toBe('waits');
    expect(h.store.readInbox(gated.id, 0).nextCursor).toBe(before);
  });

  it.each<{ name: string; act: (h: DriverHarness, taskId: string) => unknown }>([
    { name: 'say', act: (h, id) => h.app.say(id, 'Why Redis?') },
    {
      name: 'brainstorm on',
      act: (h, id) => {
        h.app.setBrainstorm(id, true);
      },
    },
  ])('$name does not start a task that waits for a slot', async ({ act }) => {
    const { h, gated } = await fullSlots();
    h.app.approve(gated.id, 'cli');

    act(h, gated.id);

    expect(h.starter.started).toEqual([]);
  });
});

describe('FactoryApp.forceRun', () => {
  function fullHarness(): DriverHarness {
    const h = harness(1);
    h.lock(h.newTask('Running').id);

    return h;
  }

  it('starts a held queued task at once while every slot is taken', () => {
    const h = fullHarness();
    const held = h.newTask('Held');

    h.app.forceRun(held.id);

    expect(h.starter.started).toEqual([held.id]);
    expect(h.starter.modes).toEqual(['at-once']);
  });

  it('resumes and starts a failed task at once', () => {
    const h = fullHarness();
    const failed = h.newTask('Failed');
    h.setStatus(failed.id, 'failed');

    h.app.forceRun(failed.id);

    expect(h.starter.started).toEqual([failed.id]);
    expect(h.store.readInbox(failed.id, h.task(failed.id).inboxCursor).events).toMatchObject([{ type: 'resume' }]);
  });

  it('starts a task that waits for a slot without a second resume', () => {
    const h = fullHarness();
    const failed = h.newTask('Failed');
    h.setStatus(failed.id, 'failed');
    h.app.resume(failed.id);

    h.app.forceRun(failed.id);

    expect(h.starter.started).toEqual([failed.id]);
    expect(h.store.readInbox(failed.id, h.task(failed.id).inboxCursor).events).toHaveLength(1);
  });

  it('refuses a gate nobody answered and a live driver', async () => {
    const h = GateFixture.harness({}, { maxParallel: 1 });
    harnesses.push(h);
    const gated = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    const running = h.newTask('Running');
    h.lock(running.id);

    expect(() => {
      h.app.forceRun(gated.id);
    }).toThrow(
      new FactoryError(
        `${gated.id} waits at the "synthesize" gate for you; run \`fac approve ${gated.id}\` or \`fac reply ${gated.id}\` first.`
      )
    );

    expect(() => {
      h.app.forceRun(running.id);
    }).toThrow(new FactoryError(`${running.id} is already running.`));
  });

  it('refuses a queued task with an open dependency unless told to ignore it', () => {
    const h = fullHarness();
    const dependency = h.newTask('Dependency');
    const dependent = h.app.newTask({ title: 'Dependent', brief: '', after: [dependency.id] }).task;

    expect(() => {
      h.app.forceRun(dependent.id);
    }).toThrow(`run \`fac force-run ${dependent.id} --ignore-dependencies\``);

    h.app.forceRun(dependent.id, { ignoreDependencies: true });

    expect(h.starter.started).toEqual([dependent.id]);
  });
});
