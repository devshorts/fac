import path from 'node:path';

import type { FileChange, WorktreeChanges } from '../git/git-service.js';

import { type DiffTotals, sumDiffTotals } from '../git/diff-totals.js';

export interface DirectoryChanges extends DiffTotals {
  /** The first two segments of the path; '.' for files in the root. */
  readonly directory: string;
}

export interface ChangesSummary {
  /** A file with committed and uncommitted changes counts once. */
  readonly totals: DiffTotals;
  /** Most changed lines first. */
  readonly directories: readonly DirectoryChanges[];
}

const DIRECTORY_DEPTH = 2;

/** The changes of a worktree as one total and one per directory; summarizeChanges totals each side on its own. */
export function summarizeDirectories({ committed, uncommitted }: WorktreeChanges): ChangesSummary {
  const files = mergedFiles([...committed, ...uncommitted]);

  const directories = [...groupByKey(files, file => directoryOf(file.path))].map(([directory, inside]) => ({
    directory,
    ...sumDiffTotals(inside),
  }));

  return {
    totals: sumDiffTotals(files),
    directories: directories.toSorted(
      (a, b) => changedLines(b) - changedLines(a) || a.directory.localeCompare(b.directory)
    ),
  };
}

function mergedFiles(changes: readonly FileChange[]): FileChange[] {
  return [...groupByKey(changes, change => change.path)].map(([file, parts]) => {
    const { insertions, deletions } = sumDiffTotals(parts);

    return { path: file, insertions, deletions };
  });
}

function groupByKey<T>(items: readonly T[], keyOf: (item: T) => string): ReadonlyMap<string, readonly T[]> {
  const groups = new Map<string, T[]>();

  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }

  return groups;
}

function directoryOf(file: string): string {
  return path.posix.dirname(file).split('/').slice(0, DIRECTORY_DEPTH).join('/');
}

function changedLines({ insertions, deletions }: DiffTotals): number {
  return insertions + deletions;
}
