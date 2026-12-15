import { describe, expect, it } from 'vitest';

import { parseRebaseConflict } from './rebase-conflict.js';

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

    expect(parseRebaseConflict(lines)).toEqual({ files: ['a.ts', 'b.ts'] });
  });

  it('is undefined without a rebase conflict line', () => {
    expect(parseRebaseConflict(['push failed', 'a.ts'])).toBeUndefined();
  });

  it('takes the files to the end when the marker is missing', () => {
    const lines = ['rebase conflict: x; conflicting files:', 'a.ts', 'b.ts'];

    expect(parseRebaseConflict(lines)).toEqual({ files: ['a.ts', 'b.ts'] });
  });
});
