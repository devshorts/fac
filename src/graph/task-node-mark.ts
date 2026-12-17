import type { TaskView } from '../engine/engine-contracts.js';
import type { TaskStatus } from '../tasks/task-state.js';

import { TREE_GLYPHS } from './tree-glyphs.js';

const STATUS_MARKS: Readonly<Record<TaskStatus, string>> = {
  ready: TREE_GLYPHS.queued,
  running: TREE_GLYPHS.running,
  awaiting_gate: TREE_GLYPHS.waiting,
  awaiting_tasks: TREE_GLYPHS.waiting,
  brainstorming: TREE_GLYPHS.waiting,
  paused: TREE_GLYPHS.waiting,
  blocked: TREE_GLYPHS.waiting,
  failed: TREE_GLYPHS.stopped,
  done: TREE_GLYPHS.done,
  split: TREE_GLYPHS.done,
  cancelled: TREE_GLYPHS.stopped,
};

/** The one-column mark of a task in the task graph. A stale task waits for a person, so it does not show as running. */
export function taskNodeMark({ stale, task }: Pick<TaskView, 'stale' | 'task'>): string {
  return stale ? TREE_GLYPHS.waiting : STATUS_MARKS[task.status];
}
