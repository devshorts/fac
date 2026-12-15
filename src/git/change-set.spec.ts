import { describe, expect, it } from 'vitest';

import type { DiffFile, DiffHunk } from './unified-diff.js';

import { buildChangeSet, type ChangedFile, type ChangeSource } from './change-set.js';

const WORKTREE: ChangeSource = { kind: 'worktree', base: 'origin/main' };

function hunk(newStart: number, newLines: number, options: { oldStart?: number; oldLines?: number } = {}): DiffHunk {
  const oldStart = options.oldStart ?? newStart;
  const oldLines = options.oldLines ?? newLines;

  return { header: `${oldStart} to ${newStart}`, oldStart, oldLines, newStart, newLines, lines: [] };
}

function diffFile(path: string, options: Partial<DiffFile> = {}): DiffFile {
  return {
    path,
    oldPath: undefined,
    status: 'modified',
    binary: false,
    additions: 0,
    deletions: 0,
    hunks: [],
    ...options,
  };
}

function only(files: readonly ChangedFile[]): ChangedFile {
  const [file] = files;
  if (file === undefined || files.length > 1) {
    throw new Error(`Expected one file, got ${files.length}`);
  }

  return file;
}

describe('buildChangeSet', () => {
  it('sorts the files by path and totals them', () => {
    const set = buildChangeSet(WORKTREE, {
      full: [diffFile('b.ts', { additions: 2, deletions: 1 }), diffFile('a.ts', { additions: 10 })],
      committed: [diffFile('b.ts')],
      uncommitted: [diffFile('a.ts')],
    });

    expect(set.files.map(file => file.path)).toEqual(['a.ts', 'b.ts']);
    expect(set.totals).toEqual({ files: 2, insertions: 12, deletions: 1 });
    expect(set.uncommittedFiles).toBe(1);
    expect(set.source).toEqual(WORKTREE);
  });

  it.each([
    { name: 'committed only', committed: ['a.ts'], uncommitted: [], expected: 'committed' },
    { name: 'uncommitted only', committed: [], uncommitted: ['a.ts'], expected: 'uncommitted' },
    { name: 'both', committed: ['a.ts'], uncommitted: ['a.ts'], expected: 'both' },
  ])('marks a file in $name diffs as $expected', ({ committed, uncommitted, expected }) => {
    const set = buildChangeSet(WORKTREE, {
      full: [diffFile('a.ts')],
      committed: committed.map(path => diffFile(path)),
      uncommitted: uncommitted.map(path => diffFile(path)),
    });

    expect(only(set.files).commit).toBe(expected);
  });

  it('matches a file edited in a commit and renamed in the worktree by its old path', () => {
    const set = buildChangeSet(WORKTREE, {
      full: [diffFile('new.ts', { status: 'renamed', oldPath: 'old.ts' })],
      committed: [diffFile('old.ts')],
      uncommitted: [diffFile('new.ts', { status: 'renamed', oldPath: 'old.ts' })],
    });

    expect(only(set.files).commit).toBe('both');
  });

  it('matches a file renamed in a commit and again in the worktree by its first path', () => {
    const set = buildChangeSet(WORKTREE, {
      full: [diffFile('third.ts', { status: 'renamed', oldPath: 'first.ts' })],
      committed: [diffFile('second.ts', { status: 'renamed', oldPath: 'first.ts' })],
      uncommitted: [diffFile('third.ts', { status: 'renamed', oldPath: 'second.ts' })],
    });

    expect(only(set.files).commit).toBe('both');
  });

  it('marks only the hunks an uncommitted hunk overlaps', () => {
    const set = buildChangeSet(WORKTREE, {
      full: [diffFile('a.ts', { hunks: [hunk(1, 7), hunk(20, 8), hunk(40, 7)] })],
      committed: [diffFile('a.ts', { hunks: [hunk(1, 7), hunk(39, 7)] })],
      uncommitted: [diffFile('a.ts', { hunks: [hunk(21, 7), hunk(47, 3)] })],
    });

    expect(only(set.files).hunks.map(entry => entry.commit)).toEqual(['committed', 'uncommitted', 'committed']);
  });

  it('lets a deletion with no new lines occupy its anchor line', () => {
    const set = buildChangeSet(WORKTREE, {
      full: [diffFile('a.ts', { hunks: [hunk(5, 0, { oldStart: 6, oldLines: 2 }), hunk(30, 4)] })],
      committed: [diffFile('a.ts', { hunks: [hunk(30, 4)] })],
      uncommitted: [diffFile('a.ts', { hunks: [hunk(5, 0, { oldStart: 6, oldLines: 2 })] })],
    });

    expect(only(set.files).hunks.map(entry => entry.commit)).toEqual(['uncommitted', 'committed']);
  });

  it('marks every hunk of a file deleted in the worktree uncommitted, even after committed edits', () => {
    const deleted = { status: 'deleted' as const, hunks: [hunk(0, 0, { oldStart: 1, oldLines: 9 })] };

    const set = buildChangeSet(WORKTREE, {
      full: [diffFile('a.ts', deleted)],
      committed: [diffFile('a.ts', { hunks: [hunk(1, 9)] })],
      uncommitted: [diffFile('a.ts', deleted)],
    });

    expect(only(set.files)).toMatchObject({ commit: 'both', hunks: [{ commit: 'uncommitted' }] });
  });

  it('marks the hunks of a file deleted in a commit committed', () => {
    const deleted = diffFile('a.ts', { status: 'deleted', hunks: [hunk(0, 0, { oldStart: 1, oldLines: 9 })] });
    const set = buildChangeSet(WORKTREE, { full: [deleted], committed: [deleted], uncommitted: [] });

    expect(only(set.files).hunks.map(entry => entry.commit)).toEqual(['committed']);
  });
});
