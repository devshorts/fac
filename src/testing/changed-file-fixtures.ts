import type { DiffLine } from '../git/unified-diff.js';
import { sumDiffTotals } from '../views/change-size.js';
import type { ChangedFile, ChangedHunk, ChangeSet } from '../views/changed-files.js';

/** A hunk whose lines are written as a diff prints them: '+added', '-removed' or ' context'. */
export function changedHunk(request: {
  start: number;
  lines: readonly string[];
  commit?: ChangedHunk['commit'];
  context?: string;
}): ChangedHunk {
  const { start, commit = 'committed', context } = request;
  const lines = numberedLines(request.lines, start);
  const oldLines = lines.filter((line) => line.kind !== 'add').length;
  const newLines = lines.filter((line) => line.kind !== 'del').length;
  const ranges = `@@ -${start},${oldLines} +${start},${newLines} @@`;
  const header = context === undefined ? ranges : `${ranges} ${context}`;
  return { header, oldStart: start, oldLines, newStart: start, newLines, lines, commit };
}

function numberedLines(texts: readonly string[], start: number): DiffLine[] {
  let oldLine = start;
  let newLine = start;
  return texts.map((raw): DiffLine => {
    const text = raw.slice(1);
    if (raw.startsWith('+')) return { kind: 'add', text, oldLine: undefined, newLine: newLine++ };
    if (raw.startsWith('-')) return { kind: 'del', text, oldLine: oldLine++, newLine: undefined };
    return { kind: 'context', text, oldLine: oldLine++, newLine: newLine++ };
  });
}

/** A committed, modified text file; additions and deletions are counted from its hunks. */
export function changedFile(path: string, overrides: Partial<ChangedFile> = {}): ChangedFile {
  const hunks = overrides.hunks ?? [changedHunk({ start: 1, lines: [' one', '-two', '+TWO', ' three'] })];
  const lines = hunks.flatMap((hunk) => hunk.lines);
  return {
    path,
    oldPath: undefined,
    status: 'modified',
    binary: false,
    additions: lines.filter((line) => line.kind === 'add').length,
    deletions: lines.filter((line) => line.kind === 'del').length,
    commit: 'committed',
    hunks,
    ...overrides,
  };
}

/** An added file of `lineCount` lines in one hunk. */
export function addedFile(path: string, lineCount: number): ChangedFile {
  const lines = Array.from({ length: lineCount }, (_, index) => `+line ${index + 1}`);
  const hunk = { ...changedHunk({ start: 1, lines }), oldStart: 0, header: `@@ -0,0 +1,${lineCount} @@` };
  return changedFile(path, { status: 'added', hunks: [hunk] });
}

export function changeSetOf(files: readonly ChangedFile[], source: ChangeSet['source'] = { kind: 'worktree', base: 'origin/main' }): ChangeSet {
  return {
    source,
    files,
    totals: sumDiffTotals(files.map((file) => ({ insertions: file.additions, deletions: file.deletions }))),
    uncommittedFiles: files.filter((file) => file.commit !== 'committed').length,
  };
}
