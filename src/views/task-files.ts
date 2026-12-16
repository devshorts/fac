import fs from 'node:fs';
import path from 'node:path';

import type { TaskFileLines } from './task-artifacts.js';

import { PR_DESCRIPTION_FILE } from '../tasks/pr-body-sources.js';
import { TASK_BRIEF_FILE } from '../tasks/task-brief.js';

export const DECISIONS_FILE = 'decisions.md';

/** Task files in the order the Files tab lists them; other *.md files follow, sorted by name. */
export const TASK_FILE_ORDER: readonly string[] = [
  TASK_BRIEF_FILE,
  'plan.md',
  'plan-review.md',
  'questions.md',
  'design.md',
  'review.md',
  PR_DESCRIPTION_FILE,
  'ci.md',
];

/** Known task files in TASK_FILE_ORDER, then the rest sorted by name. */
export function orderTaskFiles(names: readonly string[]): string[] {
  const known = TASK_FILE_ORDER.filter(name => names.includes(name));
  const others = names.filter(name => !TASK_FILE_ORDER.includes(name)).toSorted();

  return [...known, ...others];
}

/** Markdown files in a task folder: TASK_FILE_ORDER entries that exist, then other *.md sorted by name. */
export function listTaskFiles(taskDir: string): string[] {
  try {
    const names = fs
      .readdirSync(taskDir, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.md'))
      .map(entry => entry.name);

    return orderTaskFiles(names);
  } catch {
    return [];
  }
}

/** The file's text; undefined when the file cannot be read. */
export function readTaskFile(taskDir: string, name: string): string | undefined {
  try {
    return fs.readFileSync(path.join(taskDir, name), 'utf8');
  } catch {
    return undefined;
  }
}

/** The file's lines (split on \r?\n, one trailing empty line dropped). [] when the file cannot be read. */
export function readTaskFileLines(taskDir: string, name: string): string[] {
  const text = readTaskFile(taskDir, name);
  if (text === undefined) {
    return [];
  }
  const lines = text.split(/\r?\n/);

  return lines.at(-1) === '' ? lines.slice(0, -1) : lines;
}

/** Every file listTaskFiles names, with its lines. */
export function readTaskFiles(taskDir: string): TaskFileLines[] {
  return listTaskFiles(taskDir).map(name => ({ name, lines: readTaskFileLines(taskDir, name) }));
}

/** The lines of the file called `name`; [] when `files` has none. */
export function linesOfTaskFile(files: readonly TaskFileLines[], name: string): readonly string[] {
  return files.find(file => file.name === name)?.lines ?? [];
}
