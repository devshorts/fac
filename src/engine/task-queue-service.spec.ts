import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';
import type { DriverLock } from '../tasks/task-store.js';

import { FileTaskStore } from '../tasks/file-task-store.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { FactoryError } from './errors.js';
import { TaskQueueService } from './task-queue-service.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

/** A DriverHarness with a TaskQueueService over its real store. */
class QueueFixture {
  readonly h = DriverHarness.create({
    workflow: { stages: [{ name: 'build', description: 'Build', persona: 'builder', gate: 'human' }] },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });
  readonly service: TaskQueueService;

  constructor(maxParallel = 3) {
    harnesses.push(this.h);

    this.service = new TaskQueueService({
      store: this.h.store,
      maxParallel,
      driverStarter: this.h.starter,
      viewOf: task => this.h.app.getTask(task.id),
    });
  }

  /** Tasks whose state.yaml has no queueRank or hold, as ones written before the queue existed. */
  legacyTasks(...titles: string[]): TaskState[] {
    return titles
      .map(title => this.h.newTask(title))
      .map(({ queueRank: _rank, hold: _hold, ...legacy }) => {
        this.h.store.save(legacy);

        return legacy;
      });
  }

  lock(taskId: string): DriverLock {
    const lock = this.h.store.acquireLock(taskId);
    if (lock === undefined) {
      throw new Error(`could not lock ${taskId}`);
    }

    return lock;
  }

  order(): string[] {
    return this.service.queue().map(entry => entry.view.task.id);
  }

  /** A queued task the start policy may start. */
  releasedTask(title: string): TaskState {
    const task = this.h.newTask(title);
    this.service.setHold(task.id, undefined);

    return task;
  }

  /** A task whose state.yaml has a field the schema does not know. */
  unreadableTask(title: string): TaskState {
    const task = this.releasedTask(title);
    this.h.addUnknownStateField(task.id);

    return task;
  }
}

describe('TaskQueueService', () => {
  it('reserveBottomRank persists ranks for legacy tasks and ranks the new task last', () => {
    const q = new QueueFixture();
    const [first, second] = q.legacyTasks('First', 'Second');
    if (first === undefined || second === undefined) {
      throw new Error('expected two tasks');
    }

    const rank = q.service.reserveBottomRank();

    const firstRank = q.h.task(first.id).queueRank ?? '';
    const secondRank = q.h.task(second.id).queueRank ?? '';
    expect(firstRank).not.toBe('');
    expect(firstRank < secondRank).toBe(true);
    expect(secondRank < rank).toBe(true);
  });

  it('move persists the moved rank and every repair', () => {
    const q = new QueueFixture();
    q.legacyTasks('First', 'Second', 'Third');

    q.service.move('T-003', { kind: 'top' });

    expect(q.order()).toEqual(['T-003', 'T-001', 'T-002']);
    expect(q.h.store.list().every(task => task.queueRank !== undefined)).toBe(true);
  });

  it('skips a repair target whose lock is taken', () => {
    const q = new QueueFixture();
    q.legacyTasks('First', 'Second', 'Third');
    const lock = q.lock('T-001');

    q.service.move('T-003', { kind: 'top' });
    lock.release();

    expect(q.h.task('T-001').queueRank).toBeUndefined();
    expect(q.h.task('T-002').queueRank).toBeDefined();
    expect(q.h.task('T-003').queueRank).toBeDefined();
  });

  it('rejects a move of a task whose lock is taken', () => {
    const q = new QueueFixture();
    q.h.newTask('First');
    const second = q.h.newTask('Second');
    const lock = q.lock(second.id);

    expect(() => {
      q.service.move(second.id, { kind: 'top' });
    }).toThrow(FactoryError);

    expect(() => {
      q.service.move(second.id, { kind: 'top' });
    }).toThrow(`${second.id} has started; only queued tasks can change.`);

    lock.release();
  });

  it('rejects an unknown task', () => {
    const q = new QueueFixture();

    expect(() => {
      q.service.move('T-009', { kind: 'top' });
    }).toThrow('T-009 does not exist.');

    expect(() => {
      q.service.setHold('T-009', undefined);
    }).toThrow('T-009 does not exist.');
  });

  it('checks for a cycle only once it holds the state lock', () => {
    const q = new QueueFixture();
    const { paths } = q.h.repo;
    const first = q.h.newTask('First');
    const second = q.h.newTask('Second');
    fs.writeFileSync(paths.stateLockFile, JSON.stringify({ pid: 4242, startedAt: q.h.at() }));

    const otherProcessAddsTheReverse = (): void => {
      const file = paths.stateFile(second.id);

      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('dependsOn: []', `dependsOn:\n  - ${first.id}`));

      fs.rmSync(paths.stateLockFile);
    };

    const service = new TaskQueueService({
      store: new FileTaskStore(paths, q.h.env, { isPidAlive: () => true, wait: otherProcessAddsTheReverse }),
      maxParallel: 3,
      driverStarter: q.h.starter,
      viewOf: task => q.h.app.getTask(task.id),
    });

    expect(() => {
      service.addDependency(first.id, second.id);
    }).toThrow(`${first.id} -> ${second.id} -> ${first.id} would form a cycle.`);

    expect(q.h.task(first.id).dependsOn).toEqual([]);
    expect(q.h.task(second.id).dependsOn).toEqual([first.id]);
  });

  it('requireDependencies accepts known ids and rejects an unknown one', () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First');

    expect(() => {
      q.service.requireDependencies([first.id]);
    }).not.toThrow();

    expect(() => {
      q.service.requireDependencies([first.id, 'T-009']);
    }).toThrow('T-009 does not exist.');
  });

  it('requireDependencies rejects a cancelled task', () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First');
    q.h.store.save({ ...q.h.task(first.id), status: 'cancelled' });

    expect(() => {
      q.service.requireDependencies([first.id]);
    }).toThrow(`${first.id} is cancelled; nothing can wait for it.`);
  });

  it('dropDependency removes the id from every queued dependent and returns the ids it patched', () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First');
    const second = q.h.newTask('Second');
    const third = q.h.newTask('Third');
    q.service.addDependency(second.id, first.id);
    q.service.addDependency(third.id, second.id);

    const patched = q.service.dropDependency(first.id, 'queued');

    expect(patched).toEqual([second.id]);
    expect(q.h.task(second.id).dependsOn).toEqual([]);
    expect(q.h.task(third.id).dependsOn).toEqual([second.id]);
  });

  it('dropDependency skips a dependent whose lock is taken', () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First');
    const second = q.h.newTask('Second');
    q.service.addDependency(second.id, first.id);
    const lock = q.lock(second.id);

    const patched = q.service.dropDependency(first.id, 'queued');
    lock.release();

    expect(patched).toEqual([]);
    expect(q.h.task(second.id).dependsOn).toEqual([first.id]);
  });

  it("dropDependency with 'open' also patches started tasks and a task whose driver is alive", () => {
    const q = new QueueFixture();
    const [first, paused, driven, done] = ['First', 'Paused', 'Driven', 'Done'].map(title => q.h.newTask(title).id);
    if (first === undefined || paused === undefined || driven === undefined || done === undefined) {
      throw new Error('expected four tasks');
    }

    for (const id of [paused, driven, done]) {
      q.service.addDependency(id, first);
    }
    q.h.store.save({ ...q.h.task(paused), status: 'paused' });
    q.h.store.save({ ...q.h.task(done), status: 'done' });
    const lock = q.lock(driven);

    const patched = q.service.dropDependency(first, 'open');
    lock.release();

    expect(patched).toEqual([paused, driven]);
    expect(q.h.task(paused).dependsOn).toEqual([]);
    expect(q.h.task(driven).dependsOn).toEqual([]);
    expect(q.h.task(done).dependsOn).toEqual([first]);
  });

  it.each(['done', 'cancelled'] as const)('rejects a dependency change on a %s task', status => {
    const q = new QueueFixture();
    const first = q.h.newTask('First').id;
    const second = q.h.newTask('Second').id;
    q.service.addDependency(second, first);
    q.h.store.save({ ...q.h.task(second), status });
    const message = `${second} is ${status}; what it waits for can no longer change.`;

    expect(() => {
      q.service.addDependency(second, first);
    }).toThrow(message);

    expect(() => {
      q.service.removeDependency(second, first);
    }).toThrow(message);

    expect(q.h.task(second).dependsOn).toEqual([first]);
  });

  it('removes one dependency and keeps the order of the others', () => {
    const q = new QueueFixture();
    const ids = ['First', 'Second', 'Third'].map(title => q.h.newTask(title).id);
    const last = q.h.newTask('Last').id;

    ids.forEach(id => {
      q.service.addDependency(last, id);
    });

    q.service.removeDependency(last, 'T-002');

    expect(q.h.task(last).dependsOn).toEqual(['T-001', 'T-003']);
  });

  it('rejects removing from an unknown task and an id the task does not wait for', () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First').id;
    const second = q.h.newTask('Second').id;

    expect(() => {
      q.service.removeDependency('T-009', first);
    }).toThrow('T-009 does not exist.');

    expect(() => {
      q.service.removeDependency(second, first);
    }).toThrow(`${second} does not wait for ${first}.`);
  });

  it('adds a dependency once and reports what the task waits for', () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First');
    const second = q.h.newTask('Second');

    q.service.addDependency(second.id, first.id);
    q.service.addDependency(second.id, first.id);

    expect(q.h.task(second.id).dependsOn).toEqual([first.id]);
    expect(q.service.queue().map(entry => entry.waitsFor)).toEqual([[], [first.id]]);
  });

  it('sets and releases a hold with its source and reason', () => {
    const q = new QueueFixture();
    const task = q.h.newTask('First');

    q.service.setHold(task.id, { source: 'skill', reason: 'waits for design' });
    expect(q.service.queue()[0]?.hold).toEqual({ source: 'skill', reason: 'waits for design' });

    q.service.setHold(task.id, undefined);
    expect(q.h.task(task.id)).not.toHaveProperty('hold');
  });

  it('startEligible starts released tasks in queue order up to maxParallel minus live drivers', () => {
    const q = new QueueFixture(2);
    const running = q.h.newTask('Running');
    const first = q.h.newTask('First');
    const second = q.h.newTask('Second');
    q.service.setHold(first.id, undefined);
    q.service.setHold(second.id, undefined);
    const lock = q.lock(running.id);

    const started = q.service.startEligible();
    lock.release();

    expect(started).toEqual([first.id]);
    expect(q.h.starter.started).toEqual([first.id]);
  });

  it('startEligible counts a live driver whose state is unreadable', () => {
    const q = new QueueFixture(1);
    q.lock(q.unreadableTask('Running').id);
    q.releasedTask('Next');

    const started = q.service.startEligible();

    expect(started).toEqual([]);
    expect(q.h.starter.started).toEqual([]);
  });

  it('startEligible fills only the slots that unreadable live drivers leave free', () => {
    const q = new QueueFixture(2);
    q.lock(q.unreadableTask('Running').id);
    const second = q.h.newTask('Second');
    const first = q.h.newTask('First');
    q.service.move(first.id, { kind: 'top' });
    q.service.setHold(second.id, undefined);
    q.service.setHold(first.id, undefined);

    const started = q.service.startEligible();

    expect(started).toEqual([first.id]);
    expect(q.h.starter.started).toEqual([first.id]);
  });

  it('startEligible gives no slot to an unreadable task without a live driver, and never starts it', () => {
    const q = new QueueFixture(1);
    q.unreadableTask('Unreadable');
    const next = q.releasedTask('Next');

    const started = q.service.startEligible();

    expect(started).toEqual([next.id]);
    expect(q.h.starter.started).toEqual([next.id]);
  });

  it('startEligible keeps a task queued while its dependency is unreadable', () => {
    const q = new QueueFixture(3);
    const dependency = q.h.newTask('Dependency');
    const waiting = q.releasedTask('Waiting');
    q.service.addDependency(waiting.id, dependency.id);
    q.h.addUnknownStateField(dependency.id);

    const started = q.service.startEligible();

    expect(started).toEqual([]);
    expect(q.order()).toEqual([waiting.id]);
  });
});
