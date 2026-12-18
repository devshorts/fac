import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { CoarseFileClock } from '../../../testing/coarse-file-clock.js';
import { TastingWorkflow } from '../../../testing/tasting-workflow.js';
import { TaskFileSnapshot } from './task-file-snapshot.js';

describe('TaskFileSnapshot', () => {
  it('lists the files created or rewritten since it was taken', () => {
    const h = TastingWorkflow.harness();
    const { id } = h.newTask();
    const taskDir = h.repo.paths.taskDir(id);
    const clock = new CoarseFileClock();
    clock.write(path.join(taskDir, 'kept.md'), 'old');
    clock.write(path.join(taskDir, 'rewritten.md'), 'old');

    const snapshot = TaskFileSnapshot.take(h.store, id, {
      names: ['kept.md', 'rewritten.md', 'created.md', 'missing.md'],
    });

    clock.write(path.join(taskDir, 'rewritten.md'), 'new');
    h.store.writeTaskFile(id, 'created.md', 'new');
    h.store.writeTaskFile(id, 'unlisted.md', 'new');

    expect(snapshot.written()).toEqual(['rewritten.md', 'created.md']);
  });

  it('lists nothing when a second snapshot follows a run that wrote nothing', () => {
    const h = TastingWorkflow.harness();
    const { id } = h.newTask();
    h.store.writeTaskFile(id, 'notes.md', 'old');

    TaskFileSnapshot.take(h.store, id, { names: ['notes.md'] });
    const second = TaskFileSnapshot.take(h.store, id, { names: ['notes.md'] });

    expect(second.written()).toEqual([]);
  });

  it('lists a kept file that nobody wrote, but only while it exists', () => {
    const h = TastingWorkflow.harness();
    const { id } = h.newTask();
    h.store.writeTaskFile(id, 'notes.md', 'old');

    const names = ['notes.md', 'missing.md'];
    const snapshot = TaskFileSnapshot.take(h.store, id, { names, kept: names });

    expect(snapshot.written()).toEqual(['notes.md']);
  });

  it('does not list a file that was deleted since', () => {
    const h = TastingWorkflow.harness();
    const { id } = h.newTask();
    h.store.writeTaskFile(id, 'notes.md', 'old');

    const snapshot = TaskFileSnapshot.take(h.store, id, { names: ['notes.md'] });
    h.store.removeTaskFile(id, 'notes.md');

    expect(snapshot.written()).toEqual([]);
  });
});
