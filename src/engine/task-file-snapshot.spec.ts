import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { TaskFileSnapshot } from './task-file-snapshot.js';

describe('TaskFileSnapshot', () => {
  it('lists the files created or rewritten since it was taken', () => {
    const h = TastingWorkflow.harness();
    const { id } = h.newTask();
    h.store.writeTaskFile(id, 'kept.md', 'old');
    h.store.writeTaskFile(id, 'rewritten.md', 'old');
    const past = new Date('2026-01-01T00:00:00.000Z');
    fs.utimesSync(path.join(h.repo.paths.taskDir(id), 'rewritten.md'), past, past);

    const snapshot = new TaskFileSnapshot(h.store, id, ['kept.md', 'rewritten.md', 'created.md', 'missing.md']);
    h.store.writeTaskFile(id, 'rewritten.md', 'new');
    h.store.writeTaskFile(id, 'created.md', 'new');
    h.store.writeTaskFile(id, 'unlisted.md', 'new');

    expect(snapshot.written()).toEqual(['rewritten.md', 'created.md']);
  });

  it('does not list a file that was deleted since', () => {
    const h = TastingWorkflow.harness();
    const { id } = h.newTask();
    h.store.writeTaskFile(id, 'notes.md', 'old');

    const snapshot = new TaskFileSnapshot(h.store, id, ['notes.md']);
    h.store.removeTaskFile(id, 'notes.md');

    expect(snapshot.written()).toEqual([]);
  });
});
