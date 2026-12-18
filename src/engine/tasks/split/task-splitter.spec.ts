import { describe, expect, it } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';
import type { DependencyEdit, DriverLock } from '../../../tasks/task-store.js';

import { FileTaskStore } from '../../../tasks/file-task-store.js';
import { type EntryInput, SplitFixture } from '../../../testing/split-fixture.js';

const STORE = { key: 'store' };
const PAGE = { key: 'page', dependsOn: ['store'] };

function withoutRank({ queueRank: _rank, ...task }: TaskState): TaskState {
  return task;
}

const LOCK_TIMEOUT = 'the state lock stayed busy';

/** Fails as a store does while another process holds its state lock or the driver lock of one task. */
class BusySplitStore extends FileTaskStore {
  editsFail = false;
  /** Id of a task whose driver lock another process holds. */
  lockedElsewhere: string | undefined;
  savesFail = false;

  override acquireLock(taskId: string): DriverLock | undefined {
    return taskId === this.lockedElsewhere ? undefined : super.acquireLock(taskId);
  }

  override editDependencies<T>(edit: (edit: DependencyEdit) => T): T {
    if (this.editsFail) {
      throw new Error(LOCK_TIMEOUT);
    }

    return super.editDependencies(edit);
  }

  override save(state: TaskState): TaskState {
    if (this.savesFail && state.status === 'split') {
      throw new Error(LOCK_TIMEOUT);
    }

    return super.save(state);
  }
}

/** A fixture on a BusySplitStore with a task at its gate and another that waits for it. */
async function proposedOnBusyStore(...entries: EntryInput[]): Promise<{
  f: SplitFixture;
  store: BusySplitStore;
  parent: TaskState;
  dependent: TaskState;
}> {
  const stores: BusySplitStore[] = [];

  const f = new SplitFixture({
    store: (paths, env) => {
      const created = new BusySplitStore(paths, env);
      stores.push(created);

      return created;
    },
  });

  const [store] = stores;
  if (store === undefined) {
    throw new Error('the harness opened no store');
  }
  const task = f.h.newTask('Sessions');
  const dependent = f.h.newTask('Dependent');
  f.h.app.addDependency(dependent.id, task.id);

  return { f, store, dependent, parent: await f.propose(task, ...entries) };
}

/** A fixture with a task that waits at its gate with STORE and PAGE proposed. */
async function proposed(): Promise<{ f: SplitFixture; parent: TaskState }> {
  const f = new SplitFixture();

  return { f, parent: await f.propose(f.h.newTask('Sessions'), STORE, PAGE) };
}

describe('TaskSplitter', { timeout: 60_000 }, () => {
  it('creates one task per entry, linked to the parent and to each other', async () => {
    const f = new SplitFixture();
    const other = f.h.newTask('Other');

    const parent = await f.propose(
      f.h.newTask('Sessions'),
      { ...PAGE, size: 'small' },
      { ...STORE, dependsOn: [other.id] }
    );

    const report = f.h.app.split(parent.id, 'cli');

    const [page, store] = report.created.map(({ taskId }) => f.h.task(taskId));
    expect(page).toMatchObject({ title: 'Add page', parent: parent.id, dependsOn: [store?.id] });
    expect(page?.size).toEqual({ value: 'small', source: 'given' });
    expect(store).toMatchObject({ title: 'Add store', parent: parent.id, dependsOn: [other.id] });
    expect(store?.size).toBeUndefined();
    expect(f.h.taskFile(store?.id ?? '', 'brief.md')).toBe('# Add store\n\nBuild store.');

    expect(report).toMatchObject({
      taskId: parent.id,
      created: [
        { key: 'page', taskId: page?.id, title: 'Add page', dependsOn: [store?.id] },
        { key: 'store', taskId: store?.id, title: 'Add store', dependsOn: [other.id] },
      ],
    });
  });

  it.each([
    { name: 'a ranked parent', expected: ['Before', 'Add store', 'Add page', 'After'], ranked: true },
    { name: 'a parent without a rank', expected: ['Add store', 'Add page', 'Before', 'After'], ranked: false },
  ])('gives the new tasks the place of $name, in split order', async ({ expected, ranked }) => {
    const f = new SplitFixture();
    f.h.newTask('Before');
    const task = f.h.newTask('Sessions');
    f.h.newTask('After');
    const parent = await f.propose(task, STORE, PAGE);
    f.h.store.save(ranked ? parent : withoutRank(parent));

    f.h.app.split(parent.id, 'cli');

    expect(f.queueOrder()).toEqual(expected);
  });

  it('ends the parent, removes its worktree and keeps its branch', async () => {
    const { f, parent } = await proposed();

    const report = f.h.app.split(parent.id, 'skill');

    const split = await f.h.drive(parent.id);
    expect(split).toMatchObject({ status: 'split', stage: 'sketch', note: 'split into T-002, T-003' });
    expect(split.runs.map(run => run.stage)).toEqual(['sketch']);
    expect(report.worktreeKept).toBeUndefined();
    expect(f.h.worktreeExists(parent)).toBe(false);
    expect(f.h.repo.git('branch', '--list', parent.branch)).toContain(parent.branch);

    expect(f.h.app.decisionLog(parent.id).at(-1)).toMatchObject({
      kind: 'split',
      source: 'skill',
      tasks: ['T-002', 'T-003'],
    });
  });

  it('keeps a worktree with uncommitted changes and says so', async () => {
    const { f, parent } = await proposed();
    f.h.repo.writeFile(`${parent.worktree}/notes.txt`, 'mine');

    const report = f.h.app.split(parent.id, 'cli');

    expect(report.worktreeKept).toBe('it has uncommitted changes');
    expect(f.h.worktreeExists(parent)).toBe(true);
    expect(f.h.task(parent.id).status).toBe('split');
  });

  it('creates nothing and leaves the parent at its gate when one task cannot be created', async () => {
    const { f, parent } = await proposed();
    const dependent = f.h.newTask('Dependent');
    f.h.app.addDependency(dependent.id, parent.id);
    f.h.repo.git('branch', 'factory/T-004-add-page');
    const branches = f.h.repo.git('branch', '--list');
    const worktrees = f.h.repo.git('worktree', 'list');

    expect(() => f.h.app.split(parent.id, 'cli')).toThrow(/^Could not create T-004: /);

    expect(f.ids()).toEqual([parent.id, dependent.id]);
    expect(f.h.repo.git('branch', '--list')).toBe(branches);
    expect(f.h.repo.git('worktree', 'list')).toBe(worktrees);
    expect(f.h.task(parent.id)).toEqual(parent);
    expect(f.h.task(dependent.id).dependsOn).toEqual([parent.id]);
    expect(f.h.app.inboxEvents(parent.id)).toEqual([]);
    expect(f.h.store.isDriverAlive(parent.id)).toBe(false);
  });

  it('lets the first tasks wait for what the parent waits for, and the dependents for every new task', async () => {
    const f = new SplitFixture();
    const open = f.h.newTask('Open');
    const finished = f.h.newTask('Finished');
    const task = f.h.newTask('Sessions');
    const dependent = f.h.newTask('Dependent');
    f.h.app.addDependency(task.id, open.id);
    f.h.app.addDependency(task.id, finished.id);
    f.h.app.addDependency(dependent.id, open.id);
    f.h.app.addDependency(dependent.id, task.id);
    f.h.store.save({ ...f.h.task(finished.id), status: 'done' });
    const parent = await f.propose(task, STORE, PAGE);

    const { created } = f.h.app.split(parent.id, 'cli');

    const [store, page] = created;
    expect(store?.dependsOn).toEqual([open.id]);
    expect(page?.dependsOn).toEqual([store?.taskId]);
    expect(f.h.task(dependent.id).dependsOn).toEqual([open.id, store?.taskId, page?.taskId]);
  });

  it('starts only the tasks that wait for nothing, once all exist', async () => {
    const { f, parent } = await proposed();

    const report = f.h.app.split(parent.id, 'cli');

    expect(report.unfinished).toEqual([]);
    expect(report.started).toEqual(['T-002']);
    expect(f.h.starter.started).toEqual(['T-002']);
    expect(report.created.map(({ taskId }) => f.h.task(taskId).hold)).toEqual([undefined, undefined]);
  });

  it('releases and starts the other tasks when one is locked, and names the one that stays held', async () => {
    const { f, store, parent } = await proposedOnBusyStore({ key: 'cache' }, STORE, PAGE);
    store.lockedElsewhere = 'T-003';

    const report = f.h.app.split(parent.id, 'cli');

    expect(report.created.map(({ taskId }) => f.h.task(taskId).hold?.source)).toEqual(['queue', undefined, undefined]);
    expect(report.started).toEqual(['T-004']);

    expect(report.unfinished).toEqual([
      'Could not release T-003: T-003 has started; only queued tasks can change. ' +
        'If it is still queued, run `fac queue release T-003`.',
    ]);
  });

  it('reports dependents it could not point at the new tasks, and they need a person', async () => {
    const { f, store, parent, dependent } = await proposedOnBusyStore(STORE, PAGE);
    store.editsFail = true;

    const report = f.h.app.split(parent.id, 'cli');

    expect(report.unfinished).toEqual([
      `The tasks that wait for T-001 still do: ${LOCK_TIMEOUT}. ` +
        'Make each wait for the new tasks with `fac queue after`, and drop T-001 with `--remove`.',
    ]);

    expect(report.started).toEqual(['T-003']);
    f.h.setStatus(dependent.id, 'awaiting_tasks');
    expect(f.h.app.getTask(dependent.id)).toMatchObject({ ended: { split: [parent.id] }, needsYou: true });
  });

  it('leaves a split it could not save to a driver, and still links and starts the new tasks', async () => {
    const { f, store, parent, dependent } = await proposedOnBusyStore(STORE, PAGE);
    store.savesFail = true;

    const report = f.h.app.split(parent.id, 'cli');

    expect(report.unfinished).toEqual([`Could not save T-001 as split: ${LOCK_TIMEOUT}. A driver saves it instead.`]);

    expect(f.h.task(dependent.id).dependsOn).toEqual(['T-003', 'T-004']);
    expect(report.started).toEqual(['T-003']);
    expect(f.h.starter.started).toEqual([parent.id, 'T-003']);

    store.savesFail = false;
    expect(await f.h.drive(parent.id)).toMatchObject({ status: 'split', note: 'split into T-003, T-004' });
    expect(f.h.worktreeExists(parent)).toBe(false);
  });

  it('reports the split when no driver could be started', async () => {
    const { f, parent } = await proposed();
    f.h.starter.failWith = new Error('spawn failed');

    const report = f.h.app.split(parent.id, 'cli');

    expect(report.started).toEqual([]);
    expect(report.unfinished).toEqual(['Could not start the new tasks: spawn failed. Start one with `fac resume`.']);
    expect(f.h.task(parent.id).status).toBe('split');
  });

  describe('refuses, and creates nothing,', () => {
    it('while a driver runs', async () => {
      const { f, parent } = await proposed();
      const lock = f.h.lock(parent.id);

      expect(() => f.h.app.split(parent.id, 'cli')).toThrow('T-001 has a running driver');

      lock.release();
      expect(f.ids()).toEqual([parent.id]);
    });

    it('while an answer is unread', async () => {
      const { f, parent } = await proposed();
      f.h.append(parent.id, { type: 'reply', stage: 'sketch', text: 'Use Redis.', at: f.h.at() });

      expect(() => f.h.app.split(parent.id, 'cli')).toThrow('T-001 has an answer its driver has not read yet');
      expect(f.ids()).toEqual([parent.id]);
      expect(f.h.task(parent.id).status).toBe('awaiting_gate');
    });

    it('at the gate of a stage that proposes no split', async () => {
      const { f, parent } = await proposed();
      f.h.app.approve(parent.id, 'cli');
      await f.h.drive(parent.id);

      expect(() => f.h.app.split(parent.id, 'cli')).toThrow('T-001 waits at "make", which proposes no split');
      expect(f.ids()).toEqual([parent.id]);
    });

    it('a second time', async () => {
      const { f, parent } = await proposed();
      f.h.app.split(parent.id, 'cli');

      expect(() => f.h.app.split(parent.id, 'cli')).toThrow('Cannot split T-001: it is split');
      expect(f.ids()).toEqual(['T-001', 'T-002', 'T-003']);
    });

    it.each([
      { name: 'without split.json', raw: '', reason: 'T-001 has no proposed split' },
      { name: 'with an invalid one', raw: '{}', reason: 'split.json is invalid: ' },
    ])('$name', async ({ raw, reason }) => {
      const { f, parent } = await proposed();
      f.h.store.writeTaskFile(parent.id, 'split.json', raw);

      expect(() => f.h.app.split(parent.id, 'cli')).toThrow(reason);
      expect(f.ids()).toEqual([parent.id]);
    });

    it('for an unknown task', () => {
      expect(() => new SplitFixture().h.app.split('T-404', 'cli')).toThrow('No task T-404');
    });
  });
});

describe('a split task', { timeout: 60_000 }, () => {
  it('hears no messages', async () => {
    const { f, parent } = await proposed();
    f.h.app.split(parent.id, 'cli');

    expect(() => f.h.app.say(parent.id, 'Hello?')).toThrow('Nothing would hear this: T-001 is split.');
  });
});
