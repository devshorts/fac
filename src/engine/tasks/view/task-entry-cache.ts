import type { TaskState } from '../../../tasks/task-state.js';
import type { TaskStore } from '../../../tasks/task-store.js';
import type { TaskLinks } from './task-links.js';
import type { TaskView } from './task-view.js';

import { INBOX_FILE } from '../../../paths/factory-paths.js';
import { BRIEF_CHAT_FILE } from '../../../tasks/brief-chat.js';
import { GATE_QUESTIONS_FILE } from '../../../tasks/gate-questions.js';
import { TASK_ARTIFACT_FILE } from '../../../tasks/task-artifact.js';

/**
 * The part of a TaskView read from the task's own files. TaskLinks come from other tasks' files; the rest depends on
 * them or on which of its processes live. waitsForSlot is what the files say, whether or not a driver lives.
 */
export type TaskEntry = Omit<
  TaskView,
  keyof TaskLinks | 'canTalk' | 'driverAlive' | 'driverStartedAt' | 'needsYou' | 'stale'
>;

/** The files besides state.yaml that a TaskEntry is read from. */
const ENTRY_FILES = [TASK_ARTIFACT_FILE, GATE_QUESTIONS_FILE, BRIEF_CHAT_FILE, INBOX_FILE];

interface CachedEntry {
  readonly signature: string;
  readonly entry: TaskEntry;
}

/** Lists every task, reading again only those whose files changed since the previous list(). */
export class TaskEntryCache {
  private cached: ReadonlyMap<string, CachedEntry> = new Map();

  constructor(
    private readonly store: Pick<TaskStore, 'contentSignature' | 'load' | 'taskIds'>,
    private readonly entryOf: (task: TaskState) => TaskEntry
  ) {}

  /** Sorted by id; a task with an unreadable state.yaml or brief-chat.yaml is skipped and tried again on the next call. */
  list(): TaskEntry[] {
    const next = new Map<string, CachedEntry>();

    for (const taskId of this.store.taskIds()) {
      const current = this.read(taskId);
      if (current !== undefined) {
        next.set(taskId, current);
      }
    }
    this.cached = next;

    return [...next.values()].map(({ entry }) => entry);
  }

  private read(taskId: string): CachedEntry | undefined {
    const previous = this.cached.get(taskId);

    try {
      // Signed before reading: a write in between then shows as a change on the next list().
      const signature = this.store.contentSignature(taskId, ENTRY_FILES);
      if (signature === previous?.signature) {
        return previous;
      }

      return { signature, entry: this.entryOf(this.store.load(taskId)) };
    } catch {
      return undefined;
    }
  }
}
