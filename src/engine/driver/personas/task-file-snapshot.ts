import type { TaskStore } from '../../../tasks/task-store.js';

type SnapshotStore = Pick<TaskStore, 'backdateTaskFile' | 'taskFileMtime'>;

/**
 * The mtimes of some task files just before a run, to tell which of them the run wrote. A file is compared with its own
 * mtime, not the clock, so one left by an earlier run counts only when it is named as kept. Taking the snapshot
 * backdates the files, because a coarse file clock can give a rewrite the mtime the file already had.
 */
export class TaskFileSnapshot {
  private constructor(
    private readonly store: SnapshotStore,
    private readonly taskId: string,
    /** Milliseconds since the epoch; undefined for a file that did not exist. */
    private readonly before: ReadonlyMap<string, number | undefined>,
    private readonly kept: readonly string[]
  ) {}

  /** Backdates each named file that exists and records its new mtime. A kept file counts as written while it exists. */
  static take(
    store: SnapshotStore,
    taskId: string,
    { names, kept = [] }: { names: readonly string[]; kept?: readonly string[] }
  ): TaskFileSnapshot {
    const before = new Map(names.map(name => [name, store.backdateTaskFile(taskId, name)?.getTime()]));

    return new TaskFileSnapshot(store, taskId, before, kept);
  }

  /** The files of the snapshot written since it was taken, and the kept ones that exist, in the order given. */
  written(): string[] {
    return [...this.before.keys()].filter(name => {
      const mtime = this.mtimeOf(name);

      return mtime !== undefined && (mtime !== this.before.get(name) || this.kept.includes(name));
    });
  }

  private mtimeOf(name: string): number | undefined {
    return this.store.taskFileMtime(this.taskId, name)?.getTime();
  }
}
