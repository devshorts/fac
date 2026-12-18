import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';

import { DriverHarness } from '../../../testing/driver-harness.js';
import { FactoryError } from '../../errors.js';

const FILES = ['part-2.md', 'part-3.md'];

function harness(): DriverHarness {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'ship', description: 'Ship', run: 'true' }] },
    personas: [],
  });

  onTestFinished(() => h.dispose());

  return h;
}

function queueOrder(h: DriverHarness): string[] {
  return h.app.queue().map(({ view }) => view.task.title);
}

/** A queued task without a hold, so each new task makes the app try to start it. */
function waitingTask(h: DriverHarness): TaskState {
  const waiting = h.newTask('Waiting');
  h.store.save({ ...h.task(waiting.id), hold: undefined });

  return waiting;
}

describe('TaskPartQueuer', () => {
  it('queues each file after the one before it, above the tasks already queued', () => {
    const h = harness();
    const task = h.newTask('Split');
    h.newTask('Other');
    h.store.writeTaskFile(task.id, 'part-2.md', '# Add logout\n\nUsers cannot sign out.\n');
    h.store.writeTaskFile(task.id, 'part-3.md', '## Add session list\n\nUsers cannot see sessions.\n');

    const parts = h.app.queueParts(task.id, FILES);

    expect(parts).toEqual([
      { file: 'part-2.md', taskId: 'T-003', after: task.id, created: true },
      { file: 'part-3.md', taskId: 'T-004', after: 'T-003', created: true },
    ]);

    expect(h.store.load('T-003')).toMatchObject({ title: 'Add logout', parent: task.id, dependsOn: [task.id] });
    expect(h.store.load('T-004')).toMatchObject({ title: 'Add session list', parent: task.id, dependsOn: ['T-003'] });
    const order = queueOrder(h);
    expect(order.indexOf('Add session list')).toBe(order.indexOf('Add logout') + 1);
    expect(order.indexOf('Add session list')).toBeLessThan(order.indexOf('Other'));
  });

  it('makes no second task for a file that already has one', () => {
    const h = harness();
    const task = h.newTask('Split');
    h.store.writeTaskFile(task.id, 'part-2.md', '# Add logout\n');
    h.app.queueParts(task.id, FILES);
    h.store.writeTaskFile(task.id, 'part-3.md', '# Add session list\n');

    const parts = h.app.queueParts(task.id, FILES);

    expect(parts).toEqual([
      { file: 'part-2.md', taskId: 'T-002', after: task.id, created: false },
      { file: 'part-3.md', taskId: 'T-003', after: 'T-002', created: true },
    ]);

    expect(h.store.taskIds()).toEqual(['T-001', 'T-002', 'T-003']);
  });

  it('keeps the task of a file when starting a queued task fails, and makes no second one', () => {
    const h = harness();
    const task = h.newTask('Split');
    const waiting = waitingTask(h);
    h.store.writeTaskFile(task.id, 'part-2.md', '# Add logout\n');
    h.starter.failWith = new Error('spawn EAGAIN');

    expect(h.app.queueParts(task.id, FILES)).toEqual([
      { file: 'part-2.md', taskId: 'T-003', after: task.id, created: true, startFailure: 'spawn EAGAIN' },
    ]);

    h.starter.failWith = undefined;

    const parts = h.app.queueParts(task.id, FILES);

    expect(parts).toEqual([{ file: 'part-2.md', taskId: 'T-003', after: task.id, created: false }]);
    expect(h.store.taskIds()).toEqual([task.id, waiting.id, 'T-003']);
  });

  it('queues every part above the tasks already queued when starting a queued task fails', () => {
    const h = harness();
    const task = h.newTask('Split');
    h.setStatus(task.id, 'running');
    waitingTask(h);
    h.store.writeTaskFile(task.id, 'part-2.md', '# Add logout\n');
    h.store.writeTaskFile(task.id, 'part-3.md', '# Add session list\n');
    h.starter.failWith = new Error('spawn EAGAIN');

    const parts = h.app.queueParts(task.id, FILES);

    expect(parts).toEqual([
      { file: 'part-2.md', taskId: 'T-003', after: task.id, created: true, startFailure: 'spawn EAGAIN' },
      { file: 'part-3.md', taskId: 'T-004', after: 'T-003', created: true, startFailure: 'spawn EAGAIN' },
    ]);

    expect(h.store.load('T-003')).toMatchObject({ parent: task.id, partFile: 'part-2.md', dependsOn: [task.id] });
    expect(h.store.load('T-004')).toMatchObject({ parent: task.id, partFile: 'part-3.md', dependsOn: ['T-003'] });
    expect(queueOrder(h)).toEqual(['Add logout', 'Add session list', 'Waiting']);
  });

  it('reports a failed move and a failed start of the same part', () => {
    const h = harness();
    const task = h.newTask('Split');
    waitingTask(h);
    h.store.writeTaskFile(task.id, 'part-2.md', '# Add logout\n');

    vi.spyOn(h.starter, 'start').mockImplementation(() => {
      h.lock('T-003');
      throw new Error('spawn EAGAIN');
    });

    const parts = h.app.queueParts(task.id, FILES);

    expect(parts).toEqual([
      {
        file: 'part-2.md',
        taskId: 'T-003',
        after: task.id,
        created: true,
        startFailure: 'spawn EAGAIN',
        moveFailure: 'T-003 has started; only queued tasks can change.',
      },
    ]);
  });

  it('makes a task for a file name that a part of another task has', () => {
    const h = harness();
    const [first, second] = [h.newTask('First'), h.newTask('Second')];

    [first, second].forEach(({ id }) => {
      h.store.writeTaskFile(id, 'part-2.md', '# Add logout\n');
    });

    h.app.queueParts(first.id, FILES);

    expect(h.app.queueParts(second.id, FILES)).toEqual([
      { file: 'part-2.md', taskId: 'T-004', after: second.id, created: true },
    ]);
  });

  it('writes the heading of a part once, without the marks of the file', () => {
    const h = harness();
    const task = h.newTask('Split');
    h.store.writeTaskFile(task.id, 'part-2.md', '## Add logout\n\n    fac logout\n\nUsers cannot sign out.\n');

    h.app.queueParts(task.id, FILES);

    expect(h.taskFile('T-002', 'brief.md')).toBe('# Add logout\n\n    fac logout\n\nUsers cannot sign out.\n');
  });

  it('skips files that are missing or blank', () => {
    const h = harness();
    const task = h.newTask('Split');
    h.store.writeTaskFile(task.id, 'part-3.md', ' \n');

    expect(h.app.queueParts(task.id, FILES)).toEqual([]);
    expect(h.store.taskIds()).toEqual([task.id]);
  });

  it('queues the later parts when one cannot be moved up', () => {
    const h = harness();
    const task = h.newTask('Split');

    FILES.forEach(file => {
      h.store.writeTaskFile(task.id, file, `# ${file}\n`);
    });

    waitingTask(h);

    vi.spyOn(h.starter, 'start').mockImplementationOnce(() => {
      h.lock('T-003');
    });

    const parts = h.app.queueParts(task.id, FILES);

    expect(parts.map(part => part.moveFailure)).toEqual([
      'T-003 has started; only queued tasks can change.',
      undefined,
    ]);

    expect(h.store.load('T-004').dependsOn).toEqual(['T-003']);
  });

  it('names the file that has no title and keeps the part before it', () => {
    const h = harness();
    const task = h.newTask('Split');
    h.store.writeTaskFile(task.id, 'part-2.md', '# Add logout\n');
    h.store.writeTaskFile(task.id, 'part-3.md', '\nNo heading on the first line.\n');

    expect(() => h.app.queueParts(task.id, FILES)).toThrow(/^part-3\.md of T-001 was not queued: A task needs a title/);
    expect(h.task('T-002')).toMatchObject({ title: 'Add logout', parent: task.id, partFile: 'part-2.md' });
  });

  it('fails for an unknown task', () => {
    const h = harness();
    expect(() => h.app.queueParts('T-404', FILES)).toThrow(new FactoryError('No task T-404'));
  });
});
