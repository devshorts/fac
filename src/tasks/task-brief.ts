import type { TaskStore } from './task-store.js';

/** Task-folder file fac writes from the task's title and brief when it creates the task. */
export const TASK_BRIEF_FILE = 'brief.md';

/** First line of the brief fac writes, without its newline. */
export function briefHeading(title: string): string {
  return `# ${title}`;
}

/** Moves the brief's heading from one title to another; no-op when its first line is not the heading of `from`. */
export function replaceBriefHeading(
  store: Pick<TaskStore, 'replaceFirstLine'>,
  taskId: string,
  titles: { from: string; to: string }
): void {
  store.replaceFirstLine(taskId, TASK_BRIEF_FILE, { from: briefHeading(titles.from), to: briefHeading(titles.to) });
}
