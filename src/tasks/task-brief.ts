/** Task-folder file fac writes from the task's title and brief when it creates the task. */
export const TASK_BRIEF_FILE = 'brief.md';

/** First line of the brief fac writes, without its newline. */
export function briefHeading(title: string): string {
  return `# ${title}`;
}
