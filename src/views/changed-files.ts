import type { ChangedFile, ChangedHunk, ChangeSet, CommitState } from '../git/change-set.js';
import { diffTotalsParts, type DiffTotalsParts } from './change-size.js';

/** The pieces of changeSummaryLabel, for a caller that styles each one. */
export interface ChangeSummaryParts {
  readonly files: string;
  /** undefined with no changed files. */
  readonly lines: Pick<DiffTotalsParts, 'insertions' | 'deletions'> | undefined;
  /** "2 uncommitted"; undefined when every change is committed. */
  readonly uncommitted: string | undefined;
}

export function changeSummaryParts({ totals, uncommittedFiles }: ChangeSet): ChangeSummaryParts {
  const { files, insertions, deletions } = diffTotalsParts(totals);
  return {
    files,
    lines: totals.files === 0 ? undefined : { insertions, deletions },
    uncommitted: uncommittedFiles === 0 ? undefined : `${uncommittedFiles} uncommitted`,
  };
}

/** "4 files +12 -3", plus ", 2 uncommitted" when files have uncommitted edits; "0 files" with none. */
export function changeSummaryLabel(set: ChangeSet): string {
  const { files, lines, uncommitted } = changeSummaryParts(set);
  const counts = lines === undefined ? '' : ` ${lines.insertions} ${lines.deletions}`;
  return `${files}${counts}${uncommitted === undefined ? '' : `, ${uncommitted}`}`;
}

const COMMIT_LABELS: Readonly<Record<CommitState, string>> = {
  committed: 'committed',
  uncommitted: 'uncommitted',
  both: 'committed + uncommitted',
};

export function commitStateLabel(commit: CommitState): string {
  return COMMIT_LABELS[commit];
}

/**
 * "(<commit state>)" and, for a hunk, the lines it spans: its new side, or the old side of a deleted file, whose new
 * side is empty.
 */
export function contextDetail(file: ChangedFile, hunk: ChangedHunk | undefined): string {
  const state = `(${commitStateLabel(file.commit)})`;
  if (hunk === undefined) return state;
  const [start, count] = file.status === 'deleted' ? [hunk.oldStart, hunk.oldLines] : [hunk.newStart, hunk.newLines];
  return `${state} lines ${start}-${start + Math.max(count, 1) - 1}`;
}

/** "src/a.ts (committed) lines 1-4", or "src/a.ts (committed)" for a file with no hunks. */
export function fileContext(file: ChangedFile, hunk: ChangedHunk | undefined): string {
  return `${file.path} ${contextDetail(file, hunk)}`;
}

/** The first words of a message about a file: its context and a colon. */
export function fileContextPrefix(file: ChangedFile, hunk: ChangedHunk | undefined): string {
  return `${fileContext(file, hunk)}:`;
}
