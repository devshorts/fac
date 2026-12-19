import fs from 'node:fs';

import type { RuntimeEnv } from '../../env/runtime-env.js';
import type { FactoryPaths } from '../../paths/factory-paths.js';
import type { TaskStore } from '../../tasks/task-store.js';
import type { TaskQueueService } from './queue/task-queue-service.js';

import { isDoneLongerThan } from '../../tasks/done-task-age.js';
import { errorMessage } from '../errors.js';

export interface DoneTaskPrunerDeps {
  /** workflow.prune_after_days; undefined turns pruning off. Unit: 24-hour days. */
  pruneAfterDays: number | undefined;
  env: RuntimeEnv;
  paths: FactoryPaths;
  store: TaskStore;
  queue: Pick<TaskQueueService, 'dropDependencies'>;
  /** Throws when deleteTask would refuse the task; the return value is ignored. */
  requireDeletable: (taskId: string) => unknown;
}

/** Removes the folders of tasks done longer than workflow.prune_after_days. */
export class DoneTaskPruner {
  constructor(private readonly deps: DoneTaskPrunerDeps) {}

  /** Prunes and returns the line that says what went or why it failed; undefined when no task went. */
  outcome(): string | undefined {
    try {
      const pruned = this.prune();

      return pruned.length === 0 ? undefined : `pruned ${pruned.join(', ')}`;
    } catch (error) {
      return `could not prune done tasks: ${errorMessage(error)}`;
    }
  }

  /** Removes the folders of deletable tasks done longer than pruneAfterDays; returns their ids in store order. */
  prune(): string[] {
    const days = this.deps.pruneAfterDays;
    if (days === undefined) {
      return [];
    }

    const limit = { days, now: this.deps.env.now() };

    const pruned = this.deps.store
      .list()
      .filter(task => isDoneLongerThan(task, limit))
      .map(task => task.id)
      .filter(id => this.tryRemoveFolder(id));

    if (pruned.length > 0) {
      this.deps.queue.dropDependencies(pruned, 'open');
    }

    return pruned;
  }

  /** Removes the folder of a task that deleteTask would accept; false when it would refuse or the removal fails. */
  private tryRemoveFolder(taskId: string): boolean {
    try {
      this.deps.requireDeletable(taskId);
      fs.rmSync(this.deps.paths.taskDir(taskId), { recursive: true, force: true });

      return true;
    } catch {
      return false;
    }
  }
}
