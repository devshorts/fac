import type { InboxEvent, TaskState } from './task-state.js';

/** Held by exactly one driver, or one brief update, per task. Created atomically (open 'wx') with {pid, startedAt}. */
export interface DriverLock {
  release(): void;
}

export interface LiveDriver {
  /** ISO; undefined while the lock file cannot be parsed. */
  readonly startedAt: string | undefined;
}

/** Valid only inside the editDependencies callback. */
export interface DependencyEdit {
  /** Every readable task, sorted by id, read under the lock. */
  readonly tasks: readonly TaskState[];
  /** Writes dependsOn and leaves every other field as it is on disk. */
  setDependsOn(taskId: string, dependsOn: readonly string[]): void;
}

/**
 * Returns the next state of `task`, read from disk under the state lock, so it has every dependsOn edit. `tasks` is
 * every readable task, sorted by id.
 */
export type DependencyWaitDecision = (task: TaskState, tasks: readonly TaskState[]) => TaskState;

/** File-backed task persistence under .factory/tasks/<id>/. Implemented by FileTaskStore. */
export interface TaskStore {
  /** Atomically claims the next free T-NNN by mkdir of its task folder. */
  allocateId(): string;
  /** First write of state.yaml for a freshly allocated id. */
  init(state: TaskState): void;
  /** Ids of all task folders, sorted; a folder may hold no readable state.yaml. */
  taskIds(): string[];
  /** All tasks sorted by id. Unreadable task folders are skipped. */
  list(): TaskState[];
  load(taskId: string): TaskState;
  /** Differs from an earlier result once state.yaml or a named task file was written, replaced, added or removed. */
  contentSignature(taskId: string, fileNames: readonly string[]): string;
  /**
   * Validates, then writes via temp file + rename so readers never see a torn file. Keeps the dependsOn on disk
   * (state.dependsOn when there is no readable file) and returns the state it wrote.
   */
  save(state: TaskState): TaskState;
  /** The only way to change dependsOn after init. No state.yaml is written by anyone else while edit runs. */
  editDependencies<T>(edit: (edit: DependencyEdit) => T): T;
  /**
   * Runs decide and writes its result in one step that no other state write can interleave with. Returns the state on
   * disk; writes nothing when decide returns the task it was given.
   */
  settleDependencyWait(taskId: string, decide: DependencyWaitDecision): TaskState;
  appendInbox(taskId: string, event: InboxEvent): void;
  /** Events from line index fromLine onward. Malformed lines are skipped but still advance the cursor. */
  readInbox(taskId: string, fromLine: number): { events: InboxEvent[]; nextCursor: number };
  /** Returns undefined when another live process holds the lock. Steals a lock whose pid is dead. */
  acquireLock(taskId: string): DriverLock | undefined;
  /**
   * Like acquireLock, and undefined as well while `slots` or more other tasks have a live driver. Processes that call
   * it at the same time never fill more than `slots` between them.
   */
  acquireLockInFreeSlot(taskId: string, slots: number): DriverLock | undefined;
  /** liveDriver(taskId) !== undefined. */
  isDriverAlive(taskId: string): boolean;
  /** The live process that holds the task's lock; undefined when none does. */
  liveDriver(taskId: string): LiveDriver | undefined;
  /** Like acquireLock, for the one process that may run the task's brief agent. Independent of the driver lock. */
  acquireBriefLock(taskId: string): DriverLock | undefined;
  isBriefUpdateRunning(taskId: string): boolean;
  writeTaskFile(taskId: string, name: string, content: string): void;
  readTaskFile(taskId: string, name: string): string | undefined;
  /** Names of the files directly in the task folder, sorted by name; subfolders are skipped. */
  listTaskFiles(taskId: string): string[];
  /** Deletes a task-folder file; no-op when it does not exist. Same path guard as writeTaskFile. */
  removeTaskFile(taskId: string, name: string): void;
  /**
   * Replaces the first line when its bytes equal `from` (the line ends at \n, \r\n or end of file). Every other byte
   * and the modification time stay. No-op when the line differs or the file is missing. Same path guard as writeTaskFile.
   */
  replaceFirstLine(taskId: string, name: string, change: { from: string; to: string }): void;
  taskFileMtime(taskId: string, name: string): Date | undefined;
  /**
   * Moves the modification time of a task file one to two seconds back, to a whole second, so that any later write
   * changes it. Returns the new time; undefined when the file does not exist. Same path guard as writeTaskFile.
   */
  backdateTaskFile(taskId: string, name: string): Date | undefined;
}
