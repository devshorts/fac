import { describe, expect, it } from 'vitest';

import { blockedLine, parseBlockedReason } from './blocked-report.js';

describe('parseBlockedReason', () => {
  it('reads back the line that blockedLine writes', () => {
    expect(parseBlockedReason(['work', blockedLine('git push failed: fatal: no')])).toBe('git push failed: fatal: no');
  });

  it('takes the last line when there are several', () => {
    expect(parseBlockedReason(['BLOCKED: first', 'BLOCKED: second', 'bye'])).toBe('second');
  });

  it.each(['**BLOCKED: git commit failed**', '**BLOCKED:** git commit failed', '`BLOCKED: git commit failed`  '])(
    'drops the markdown emphasis of %s',
    line => {
      expect(parseBlockedReason([line])).toBe('git commit failed');
    }
  );

  it('keeps the backticks of a reason in a plain line', () => {
    expect(parseBlockedReason(['BLOCKED: no file `a.ts`'])).toBe('no file `a.ts`');
  });

  it.each(['blocked: lower case', 'The task is BLOCKED: no', 'BLOCKED', 'BLOCKED:  ', ''])('ignores "%s"', line => {
    expect(parseBlockedReason([line])).toBeUndefined();
  });
});
