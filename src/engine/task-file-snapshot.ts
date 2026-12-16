import type { TaskStore } from '../tasks/task-store.js';

/**
 * The mtimes of some task files just before a run, to tell which of them the run wrote. A file is compared with its own
 * mtime, not the clock, so one left by an earlier run never counts.
 */
export class TaskFileSnapshot {
  private readonly before: ReadonlyMap<string, number | undefined>;

  constructor(
    private readonly store: Pick<TaskStore, 'taskFileMtime'>,
    private readonly taskId: string,
    names: readonly string[]
  ) {
    this.before = new Map(names.map(name => [name, this.mtimeOf(name)]));
  }

  /** The files of the snapshot written since it was taken, in the order given. */
  written(): string[] {
    return [...this.before.keys()].filter(name => {
      const mtime = this.mtimeOf(name);

      return mtime !== undefined && mtime !== this.before.get(name);
    });
  }

  private mtimeOf(name: string): number | undefined {
    return this.store.taskFileMtime(this.taskId, name)?.getTime();
  }
}
