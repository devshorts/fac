import fs from 'node:fs';

/** Markdown files in a task folder (brief.md, plan.md, questions.md, ...), sorted by name. */
export function listTaskFiles(taskDir: string): string[] {
  try {
    return fs
      .readdirSync(taskDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}
