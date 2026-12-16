import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { DriverHarness } from '../testing/driver-harness.js';
import { FactoryError } from './errors.js';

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

    vi.spyOn(h.app, 'moveQueued').mockImplementationOnce(() => {
      throw new FactoryError('T-002 has started');
    });

    const parts = h.app.queueParts(task.id, FILES);

    expect(parts.map(part => part.moveFailure)).toEqual(['T-002 has started', undefined]);
    expect(h.store.load('T-003').dependsOn).toEqual(['T-002']);
  });

  it('names the file that has no title and keeps the part before it', () => {
    const h = harness();
    const task = h.newTask('Split');
    h.store.writeTaskFile(task.id, 'part-2.md', '# Add logout\n');
    h.store.writeTaskFile(task.id, 'part-3.md', '\nNo heading on the first line.\n');

    expect(() => h.app.queueParts(task.id, FILES)).toThrow(/^part-3\.md of T-001 was not queued: A task needs a title/);
    expect(h.store.readTaskFile(task.id, 'part-2.id')).toBe('T-002\n');
  });

  it('fails for an unknown task', () => {
    const h = harness();
    expect(() => h.app.queueParts('T-404', FILES)).toThrow(new FactoryError('No task T-404'));
  });
});
