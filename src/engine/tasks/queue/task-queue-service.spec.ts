import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';
import type { WorkflowInput } from '../../../testing/temp-repo.js';

import { FileTaskStore } from '../../../tasks/file-task-store.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { FactoryError } from '../../errors.js';
import { settleDependencyWait } from './dependency-wait.js';
import { TaskQueueService } from './task-queue-service.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

const BUILD_STAGE = { name: 'build', description: 'Build', persona: 'builder', gate: 'human' } as const;

const WAIT_STAGES: WorkflowInput['stages'] = [
  BUILD_STAGE,
  { name: 'land', description: 'Land', run: 'true', waitForDependencies: true },
  { name: 'tidy', description: 'Tidy', run: 'true' },
];

/** A DriverHarness with a TaskQueueService over its real store. */
class QueueFixture {
  readonly h: DriverHarness;
  readonly service: TaskQueueService;
  /** The task ids of each viewsAmong call. */
  readonly viewedAmong: string[][] = [];

  constructor(maxParallel = 3, stages: WorkflowInput['stages'] = [BUILD_STAGE]) {
    this.h = DriverHarness.create({
      workflow: { stages },
      personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
    });

    harnesses.push(this.h);

    this.service = new TaskQueueService({
      store: this.h.store,
      maxParallel,
      env: this.h.env,
      driverStarter: this.h.starter,
      viewsAmong: tasks => {
        this.viewedAmong.push(tasks.map(({ id }) => id));

        return task => this.h.app.getTask(task.id);
      },
      workflowOf: () => this.h.app.config.workflow,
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

describe('TaskQueueService.addDependency in a workflow with a stage that waits', () => {
  class WaitFixture {
    readonly first: string;
    readonly q = new QueueFixture(3, WAIT_STAGES);
    readonly second: string;

    constructor() {
      this.first = this.q.h.newTask('First').id;
      this.second = this.q.h.newTask('Second').id;
    }

    add(): void {
      this.q.service.addDependency(this.second, this.first);
    }

    dependencies(): string[] {
      return this.q.h.task(this.second).dependsOn;
    }

    place(stage: string, status: TaskState['status']): void {
      this.q.h.store.save({ ...this.q.h.task(this.second), stage, status });
    }

    /** What the driver writes just before the stage starts. */
    settle(): TaskState {
      const { store, app } = this.q.h;

      return store.settleDependencyWait(this.second, task =>
        settleDependencyWait({
          task,
          workflow: app.config.workflow,
          openDependencies: task.dependsOn,
          hold: undefined,
          overdueConflict: undefined,
          now: this.q.h.at(),
        })
      );
    }
  }

  const refusal = 'T-002 is past the stage that waits for dependencies; it can no longer wait for T-001.';

  it.each([
    ['build', 'running'],
    ['land', 'ready'],
    ['land', 'awaiting_tasks'],
  ] as const)('accepts one at %s while the task is %s', (stage, status) => {
    const tasks = new WaitFixture();
    tasks.place(stage, status);

    tasks.add();

    expect(tasks.dependencies()).toEqual([tasks.first]);
  });

  it.each([
    ['land', 'running'],
    ['tidy', 'ready'],
  ] as const)('refuses one at %s while the task is %s', (stage, status) => {
    const tasks = new WaitFixture();
    tasks.place(stage, status);

    expect(() => {
      tasks.add();
    }).toThrow(new FactoryError(refusal));

    expect(tasks.dependencies()).toEqual([]);
  });

  it('makes the task wait when it is added just before the stage starts, and refuses it just after', () => {
    const before = new WaitFixture();
    before.place('land', 'ready');
    before.add();
    expect(before.settle().status).toBe('awaiting_tasks');

    const after = new WaitFixture();
    after.place('land', 'ready');
    expect(after.settle().status).toBe('running');

    expect(() => {
      after.add();
    }).toThrow(refusal);
  });

  it('adds one the task already has without an error after the stage', () => {
    const tasks = new WaitFixture();
    tasks.add();
    tasks.place('tidy', 'running');

    tasks.add();

    expect(tasks.dependencies()).toEqual([tasks.first]);
  });
});

describe('TaskQueueService.startedWaiters', () => {
  /** T-002, at the stage and status, depends on T-001. */
  function dependentAt(
    stage: string,
    status: TaskState['status'],
    stages: WorkflowInput['stages'] = WAIT_STAGES
  ): QueueFixture {
    const q = new QueueFixture(3, stages);
    const first = q.h.newTask('First').id;
    const second = q.h.newTask('Second').id;
    q.service.addDependency(second, first);
    q.h.store.save({ ...q.h.task(second), stage, status });

    return q;
  }

  it.each([
    ['build', 'running', ['T-002']],
    ['build', 'paused', ['T-002']],
    ['land', 'awaiting_tasks', ['T-002']],
    ['build', 'ready', []],
    ['land', 'running', []],
    ['tidy', 'paused', []],
    ['build', 'cancelled', []],
  ] as const)('reads a dependent at %s that is %s', (stage, status, expected) => {
    const q = dependentAt(stage, status);

    expect(q.service.startedWaiters('T-001')).toEqual(expected);
  });

  it('includes a queued task whose driver is alive', () => {
    const q = dependentAt('build', 'ready');
    const lock = q.h.store.acquireLock('T-002');

    const waiters = q.service.startedWaiters('T-001');
    lock?.release();

    expect(waiters).toEqual(['T-002']);
  });

  it('is empty when no stage waits', () => {
    const q = dependentAt('build', 'paused', [BUILD_STAGE]);

    expect(q.service.startedWaiters('T-001')).toEqual([]);
  });
});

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

  it('queue reads the store once and derives every view from that list', () => {
    const q = new QueueFixture();
    const ids = ['First', 'Second'].map(title => q.h.newTask(title).id);
    const list = vi.spyOn(q.h.store, 'list');

    const order = q.order();

    expect(list).toHaveBeenCalledOnce();
    expect(q.viewedAmong).toEqual([ids]);
    expect(order).toEqual(ids);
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
    const lock = q.h.lock('T-001');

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
    const lock = q.h.lock(second.id);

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
      env: q.h.env,
      driverStarter: q.h.starter,
      viewsAmong: () => task => q.h.app.getTask(task.id),
      workflowOf: () => q.h.app.config.workflow,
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

  it('dropDependencies removes the id from every queued dependent and returns the ids it patched', () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First');
    const second = q.h.newTask('Second');
    const third = q.h.newTask('Third');
    q.service.addDependency(second.id, first.id);
    q.service.addDependency(third.id, second.id);

    const patched = q.service.dropDependencies([first.id], 'queued');

    expect(patched).toEqual([second.id]);
    expect(q.h.task(second.id).dependsOn).toEqual([]);
    expect(q.h.task(third.id).dependsOn).toEqual([second.id]);
  });

  it('dropDependencies removes several ids from one dependent and returns it once', () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First').id;
    const second = q.h.newTask('Second').id;
    const third = q.h.newTask('Third').id;
    const last = q.h.newTask('Last').id;

    for (const id of [first, second, third]) {
      q.service.addDependency(last, id);
    }

    const patched = q.service.dropDependencies([first, third], 'open');

    expect(patched).toEqual([last]);
    expect(q.h.task(last).dependsOn).toEqual([second]);
  });

  it('dropDependencies skips a dependent whose lock is taken', () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First');
    const second = q.h.newTask('Second');
    q.service.addDependency(second.id, first.id);
    const lock = q.h.lock(second.id);

    const patched = q.service.dropDependencies([first.id], 'queued');
    lock.release();

    expect(patched).toEqual([]);
    expect(q.h.task(second.id).dependsOn).toEqual([first.id]);
  });

  it("dropDependencies with 'open' also patches started tasks and a task whose driver is alive", () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First').id;
    const paused = q.h.newTask('Paused').id;
    const driven = q.h.newTask('Driven').id;
    const done = q.h.newTask('Done').id;

    for (const id of [paused, driven, done]) {
      q.service.addDependency(id, first);
    }
    q.h.store.save({ ...q.h.task(paused), status: 'paused' });
    q.h.store.save({ ...q.h.task(done), status: 'done' });
    const lock = q.h.lock(driven);

    const patched = q.service.dropDependencies([first], 'open');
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
    const lock = q.h.lock(running.id);

    const started = q.service.startEligible();
    lock.release();

    expect(started).toEqual([first.id]);
    expect(q.h.starter.started).toEqual([first.id]);
  });

  it('startEligible skips a task whose brief is being updated and starts the next one', () => {
    const q = new QueueFixture(1);
    const updating = q.releasedTask('Updating');
    const next = q.releasedTask('Next');
    const lock = q.h.store.acquireBriefLock(updating.id);

    const started = q.service.startEligible();
    lock?.release();

    expect(started).toEqual([next.id]);
  });

  it('moves, holds, releases and orders a task while its brief is being updated', () => {
    const q = new QueueFixture();
    const first = q.h.newTask('First');
    const updating = q.h.newTask('Updating');
    const lock = q.h.store.acquireBriefLock(updating.id);

    q.service.move(updating.id, { kind: 'top' });
    q.service.setHold(updating.id, undefined);
    expect(q.h.task(updating.id).hold).toBeUndefined();
    q.service.setHold(updating.id, { source: 'cli', reason: 'waits for design' });
    q.service.addDependency(updating.id, first.id);
    lock?.release();

    expect(q.order()).toEqual([updating.id, first.id]);

    expect(q.h.task(updating.id)).toMatchObject({
      hold: { source: 'cli', reason: 'waits for design' },
      dependsOn: [first.id],
    });
  });

  it('startEligible counts a live driver whose state is unreadable', () => {
    const q = new QueueFixture(1);
    q.h.lock(q.unreadableTask('Running').id);
    q.releasedTask('Next');

    const started = q.service.startEligible();

    expect(started).toEqual([]);
    expect(q.h.starter.started).toEqual([]);
  });

  it('startEligible fills only the slots that unreadable live drivers leave free', () => {
    const q = new QueueFixture(2);
    q.h.lock(q.unreadableTask('Running').id);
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
