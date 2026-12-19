import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { TaskState } from '../../tasks/task-state.js';

import { GhDriverHarness } from '../../testing/gh-driver-harness.js';
import { SettableClockEnv } from '../../testing/settable-clock-env.js';
import { FactoryError } from '../errors.js';
import { DoneTaskPruner } from './done-task-pruner.js';

const NOW = '2026-03-01T12:00:00.000Z';
const MS_PER_DAY = 86_400_000;

interface PrunerOptions {
  days: number | undefined;
  requireDeletable?: (taskId: string) => unknown;
}

/** A repo with the clock at NOW and a queue that records dependency drops and throws `dropFailure` when set. */
class PrunerFixture extends GhDriverHarness {
  dropFailure: Error | undefined;
  readonly dropped: [readonly string[], 'open' | 'queued'][] = [];

  constructor() {
    super({ env: new SettableClockEnv(new Date(NOW)) });
  }

  /** A task without a worktree that became done `daysAgo` days before NOW. */
  finished(title: string, daysAgo: number): TaskState {
    const { id } = this.h.newTask(title);
    this.h.setStatus(id, 'done');
    this.h.app.clean(id, { force: false });

    return this.save(id, { status: 'done', updatedAt: new Date(Date.parse(NOW) - daysAgo * MS_PER_DAY).toISOString() });
  }

  hasFolder(taskId: string): boolean {
    return fs.existsSync(this.h.repo.paths.taskDir(taskId));
  }

  pruner({ days, requireDeletable = () => undefined }: PrunerOptions): DoneTaskPruner {
    return new DoneTaskPruner({
      pruneAfterDays: days,
      env: this.h.env,
      paths: this.h.repo.paths,
      store: this.h.store,
      queue: {
        dropDependencies: (ids, dependents) => {
          if (this.dropFailure !== undefined) {
            throw this.dropFailure;
          }
          this.dropped.push([ids, dependents]);

          return [];
        },
      },
      requireDeletable,
    });
  }
}

describe('DoneTaskPruner.prune', () => {
  it('returns [] without pruneAfterDays', () => {
    const f = new PrunerFixture();
    const old = f.finished('Old', 400);

    expect(f.pruner({ days: undefined }).prune()).toEqual([]);
    expect(f.hasFolder(old.id)).toBe(true);
    expect(f.dropped).toEqual([]);
  });

  it('removes a task done longer than the limit', () => {
    const f = new PrunerFixture();
    const old = f.finished('Old', 8);

    expect(f.pruner({ days: 7 }).prune()).toEqual([old.id]);
    expect(f.hasFolder(old.id)).toBe(false);
  });

  it('keeps a task that fails the deletability check', () => {
    const f = new PrunerFixture();
    const refused = f.finished('Refused', 8);
    const old = f.finished('Old', 8);

    const requireDeletable = (taskId: string): void => {
      if (taskId === refused.id) {
        throw new FactoryError('busy');
      }
    };

    expect(f.pruner({ days: 7, requireDeletable }).prune()).toEqual([old.id]);
    expect(f.hasFolder(refused.id)).toBe(true);
  });

  it('drops dependencies on the removed tasks', () => {
    const f = new PrunerFixture();
    const first = f.finished('First', 8);
    const second = f.finished('Second', 9);

    f.pruner({ days: 7 }).prune();

    expect(f.dropped).toEqual([[[first.id, second.id], 'open']]);
  });
});

describe('DoneTaskPruner.outcome', () => {
  it('says which tasks went', () => {
    const f = new PrunerFixture();
    const first = f.finished('First', 8);
    const second = f.finished('Second', 9);

    expect(f.pruner({ days: 7 }).outcome()).toBe(`pruned ${first.id}, ${second.id}`);
  });

  it('is undefined when no task went', () => {
    const f = new PrunerFixture();
    f.finished('Recent', 6);

    expect(f.pruner({ days: 7 }).outcome()).toBeUndefined();
  });

  it('reports a failure', () => {
    const f = new PrunerFixture();
    f.finished('Old', 8);
    f.dropFailure = new Error('boom');

    expect(f.pruner({ days: 7 }).outcome()).toBe('could not prune done tasks: boom');
  });
});
