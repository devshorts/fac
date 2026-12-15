import { describe, expect, it } from 'vitest';

import { resumeCommandLine, shellQuote } from './task-labels.js';

describe('resumeCommandLine', () => {
  it('quotes only the words that need it', () => {
    expect(shellQuote('--resume')).toBe('--resume');
    expect(shellQuote("it's here")).toBe(`'it'\\''s here'`);
  });

  it('changes into the worktree before resuming', () => {
    const line = resumeCommandLine({ argv: ['claude', '--resume', 'abc-123'], cwd: '/repo/.factory/worktrees/T-001' });

    expect(line).toBe('cd /repo/.factory/worktrees/T-001 && claude --resume abc-123');
  });
});
