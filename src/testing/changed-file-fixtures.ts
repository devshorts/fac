import type { DiffLine } from '../git/unified-diff.js';

import {
  type ChangedFile,
  type ChangedHunk,
  type ChangeSet,
  changeSetOf,
  type ChangeSource,
} from '../git/change-set.js';

/** A hunk whose lines are written as a diff prints them: '+added', '-removed' or ' context'. */
export function changedHunk(request: {
  start: number;
  lines: readonly string[];
  commit?: ChangedHunk['commit'];
  context?: string;
}): ChangedHunk {
  const { start, commit = 'committed', context } = request;
  const lines = numberedLines(request.lines, start);
  const oldLines = lines.filter(line => line.kind !== 'add').length;
  const newLines = lines.filter(line => line.kind !== 'del').length;
  const ranges = `@@ -${start},${oldLines} +${start},${newLines} @@`;
  const header = context === undefined ? ranges : `${ranges} ${context}`;

  return { header, oldStart: start, oldLines, newStart: start, newLines, lines, commit };
}

function numberedLines(texts: readonly string[], start: number): DiffLine[] {
  let oldLine = start;
  let newLine = start;

  return texts.map((raw): DiffLine => {
    const text = raw.slice(1);
    if (raw.startsWith('+')) {
      return { kind: 'add', text, oldLine: undefined, newLine: newLine++ };
    }
    if (raw.startsWith('-')) {
      return { kind: 'del', text, oldLine: oldLine++, newLine: undefined };
    }

    return { kind: 'context', text, oldLine: oldLine++, newLine: newLine++ };
  });
}

/** A committed, modified text file; additions and deletions are counted from its hunks. */
export function changedFile(path: string, overrides: Partial<ChangedFile> = {}): ChangedFile {
  const hunks = overrides.hunks ?? [changedHunk({ start: 1, lines: [' one', '-two', '+TWO', ' three'] })];
  const lines = hunks.flatMap(hunk => hunk.lines);

  return {
    path,
    oldPath: undefined,
    status: 'modified',
    binary: false,
    additions: lines.filter(line => line.kind === 'add').length,
    deletions: lines.filter(line => line.kind === 'del').length,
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

/** 1241 rows; the second hunk starts on row 487, so one jump reaches CHANGE_LINE_CAP (500). */
export function longChangedFile(): ChangedFile {
  return changedFile('long.txt', {
    hunks: [
      changedHunk({ start: 1, lines: Array.from({ length: 485 }, (_, index) => `+head ${index}`) }),
      changedHunk({ start: 900, lines: Array.from({ length: 754 }, (_, index) => `+tail ${index}`) }),
    ],
  });
}

/** The files of a task worktree compared with origin/main, unless `source` says otherwise. */
export function sampleChangeSet(
  files: readonly ChangedFile[],
  source: ChangeSource = { kind: 'worktree', base: 'origin/main' }
): ChangeSet {
  return changeSetOf(source, files);
}
