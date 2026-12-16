import { describe, expect, it } from 'vitest';

import { CONFLICT_INSTRUCTION, parseRebaseConflict } from './rebase-conflict.js';

describe('parseRebaseConflict', () => {
  it('takes the files between the header and the base-commit marker', () => {
    const lines = [
      'CONFLICT (content): Merge conflict in a.ts',
      'rebase conflict: factory/T-1 does not rebase cleanly onto origin/main; conflicting files:',
      'a.ts',
      '  b.ts  ',
      '',
      'commits on origin/main since the merge base:',
      'abc1234 other task',
    ];

    expect(parseRebaseConflict(lines)?.files).toEqual(['a.ts', 'b.ts']);
  });

  it('is undefined without a rebase conflict line', () => {
    expect(parseRebaseConflict(['push failed', 'a.ts'])).toBeUndefined();
  });

  it('takes the files to the end when the marker is missing', () => {
    const lines = ['rebase conflict: x; conflicting files:', 'a.ts', 'b.ts'];

    expect(parseRebaseConflict(lines)?.files).toEqual(['a.ts', 'b.ts']);
  });

  it('reports the lines from the instruction to the end', () => {
    const report = [
      CONFLICT_INSTRUCTION,
      'rebase conflict: x; conflicting files:',
      'a.ts',
      'commits on origin/main since the merge base:',
      'abc1234 other',
    ];

    expect(parseRebaseConflict(['Rebasing (1/1)', ...report])).toEqual({ files: ['a.ts'], report });
  });

  it('reports from the header when no instruction precedes it', () => {
    const report = ['rebase conflict: x; conflicting files:', 'a.ts'];

    expect(parseRebaseConflict(['Rebasing (1/1)', ...report])?.report).toEqual(report);
  });

  it('reads the last report when the output has several', () => {
    const last = ['rebase conflict: x; conflicting files:', 'b.ts'];

    expect(parseRebaseConflict(['rebase conflict: x; conflicting files:', 'a.ts', ...last])).toEqual({
      files: ['b.ts'],
      report: last,
    });
  });
});
