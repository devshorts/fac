import type { DiffFile, DiffHunk } from './unified-diff.js';

import { type DiffTotals, sumDiffTotals } from './diff-totals.js';

export type CommitState = 'both' | 'committed' | 'uncommitted';

export interface ChangedHunk extends DiffHunk {
  readonly commit: Exclude<CommitState, 'both'>;
}

export interface ChangedFile extends Omit<DiffFile, 'hunks'> {
  readonly commit: CommitState;
  readonly hunks: readonly ChangedHunk[];
}

/** Where a task's changes were read from. */
export type ChangeSource =
  /** base: the ref compared against, e.g. origin/main, or a short sha. */
  | { readonly kind: 'branch'; readonly branch: string }
  /** The worktree is gone and the branch is kept. */
  | { readonly kind: 'gone' }
  /** The worktree and the branch are both gone. */
  | { readonly kind: 'worktree'; readonly base: string };

/**
 * The repository files a task changed against its base. A file whose uncommitted edit restores the base content is left
 * out, although its committed change is still on the branch.
 */
export interface ChangeSet {
  readonly source: ChangeSource;
  /** Sorted by path. */
  readonly files: readonly ChangedFile[];
  readonly totals: DiffTotals;
  /** Files with uncommitted edits, those with committed ones too included. */
  readonly uncommittedFiles: number;
}

/** The diffs a ChangeSet is joined from. full and uncommitted end at the worktree, so their new-side lines agree. */
export interface ChangeDiffs {
  /** Base to worktree. */
  readonly full: readonly DiffFile[];
  /** Base to HEAD. */
  readonly committed: readonly DiffFile[];
  /** HEAD to worktree. */
  readonly uncommitted: readonly DiffFile[];
}

/** Marks each file and hunk of the full diff committed or uncommitted by its presence in the other two. */
export function buildChangeSet(source: ChangeSource, diffs: ChangeDiffs): ChangeSet {
  return changeSetOf(source, diffs.full.map(file => joinFile(file, diffs)).sort(byPath));
}

/** Totals the files, which are sorted by path already. */
export function changeSetOf(source: ChangeSource, files: readonly ChangedFile[]): ChangeSet {
  return {
    source,
    files,
    totals: sumDiffTotals(files.map(file => ({ insertions: file.additions, deletions: file.deletions }))),
    uncommittedFiles: files.filter(file => file.commit !== 'committed').length,
  };
}

function byPath(left: ChangedFile, right: ChangedFile): number {
  if (left.path === right.path) {
    return 0;
  }

  return left.path < right.path ? -1 : 1;
}

function joinFile(file: DiffFile, diffs: ChangeDiffs): ChangedFile {
  const commit = commitStateOf(file, diffs);
  const edits = diffs.uncommitted.filter(other => other.path === file.path).flatMap(other => other.hunks);
  const hunks = file.hunks.map(hunk => ({ ...hunk, commit: hunkCommit({ file, hunk, commit, edits }) }));

  return { ...file, commit, hunks };
}

function commitStateOf(file: DiffFile, { committed, uncommitted }: ChangeDiffs): CommitState {
  if (!touches(uncommitted, file)) {
    return 'committed';
  }

  return touches(committed, file) ? 'both' : 'uncommitted';
}

/** A rename counts under both of its paths: one diff can hold the edit and another the rename, or a later rename. */
function touches(diff: readonly DiffFile[], file: DiffFile): boolean {
  const paths = pathsOf(file);

  return diff.some(other => pathsOf(other).some(path => paths.includes(path)));
}

function pathsOf(file: DiffFile): string[] {
  return file.oldPath === undefined ? [file.path] : [file.path, file.oldPath];
}

function hunkCommit(request: {
  file: DiffFile;
  hunk: DiffHunk;
  commit: CommitState;
  /** The file's uncommitted hunks. */
  edits: readonly DiffHunk[];
}): ChangedHunk['commit'] {
  const { file, hunk, commit, edits } = request;
  if (commit !== 'both') {
    return commit;
  }
  if (file.status === 'deleted') {
    return 'uncommitted';
  }

  return edits.some(edit => overlaps(edit, hunk)) ? 'uncommitted' : 'committed';
}

function overlaps(left: DiffHunk, right: DiffHunk): boolean {
  return left.newStart < newEnd(right) && right.newStart < newEnd(left);
}

/** The line after the hunk's new side; a hunk with no new lines takes up the line it is anchored to. */
function newEnd(hunk: DiffHunk): number {
  return hunk.newStart + Math.max(hunk.newLines, 1);
}
