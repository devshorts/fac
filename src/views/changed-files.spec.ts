import { describe, expect, it } from 'vitest';

import type { ChangedHunk } from '../git/change-set.js';
import { changedFile, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { changeSummaryLabel, changeSummaryParts, fileContext, fileContextPrefix } from './changed-files.js';

const COMMITTED = changedFile('a.ts', { additions: 12, deletions: 3 });
const UNCOMMITTED = changedFile('b.ts', { additions: 0, deletions: 0, commit: 'uncommitted' });

describe('changeSummaryParts', () => {
  it('names the uncommitted files only when there are any', () => {
    expect(changeSummaryParts(sampleChangeSet([COMMITTED]))).toEqual({
      files: '1 file',
      lines: { insertions: '+12', deletions: '-3' },
      uncommitted: undefined,
    });
    expect(changeSummaryParts(sampleChangeSet([COMMITTED, UNCOMMITTED]))).toEqual({
      files: '2 files',
      lines: { insertions: '+12', deletions: '-3' },
      uncommitted: '1 uncommitted',
    });
  });

  it('counts no lines for an empty change set', () => {
    expect(changeSummaryParts(sampleChangeSet([]))).toEqual({ files: '0 files', lines: undefined, uncommitted: undefined });
  });
});

describe('changeSummaryLabel', () => {
  it.each([
    { files: [], expected: '0 files' },
    { files: [COMMITTED], expected: '1 file +12 -3' },
    { files: [COMMITTED, UNCOMMITTED], expected: '2 files +12 -3, 1 uncommitted' },
  ])('reads "$expected"', ({ files, expected }) => {
    expect(changeSummaryLabel(sampleChangeSet(files))).toBe(expected);
  });
});

describe('fileContext', () => {
  function hunk(ranges: Partial<ChangedHunk>): ChangedHunk {
    return { header: '', oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: [], commit: 'committed', ...ranges };
  }

  const file = changedFile('a.txt', { hunks: [] });
  const first = hunk({ newStart: 1, newLines: 4 });
  const second = hunk({ newStart: 12, newLines: 5, oldStart: 10, oldLines: 6 });

  it.each([
    { name: 'the first hunk', input: file, selected: first, expected: 'a.txt (committed) lines 1-4' },
    { name: 'another hunk', input: file, selected: second, expected: 'a.txt (committed) lines 12-16' },
    { name: 'a file with both kinds of work', input: { ...file, commit: 'both' as const }, selected: first, expected: 'a.txt (committed + uncommitted) lines 1-4' },
    { name: 'a deleted file by its old lines', input: { ...file, status: 'deleted' as const }, selected: second, expected: 'a.txt (committed) lines 10-15' },
    { name: 'a hunk that only removes lines', input: file, selected: hunk({ newStart: 5, newLines: 0 }), expected: 'a.txt (committed) lines 5-5' },
    { name: 'a file without hunks', input: file, selected: undefined, expected: 'a.txt (committed)' },
  ])('names $name', ({ input, selected, expected }) => {
    expect(fileContext(input, selected)).toBe(expected);
    expect(fileContextPrefix(input, selected)).toBe(`${expected}:`);
  });
});
