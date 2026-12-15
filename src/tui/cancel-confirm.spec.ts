import { describe, expect, it } from 'vitest';

import { cancelNotice } from './cancel-confirm.js';

describe('cancelNotice', () => {
  it.each([
    {
      name: 'everything',
      preview: { taskId: 'T-021', worktree: true, branch: true, pullRequest: 23 },
      expected: 'Press x again to cancel T-021 (removes worktree, branch, closes PR #23)',
    },
    {
      name: 'no PR',
      preview: { taskId: 'T-021', worktree: true, branch: true },
      expected: 'Press x again to cancel T-021 (removes worktree, branch)',
    },
    {
      name: 'only a PR',
      preview: { taskId: 'T-021', worktree: false, branch: false, pullRequest: 7 },
      expected: 'Press x again to cancel T-021 (closes PR #7)',
    },
    {
      name: 'nothing left to remove',
      preview: { taskId: 'T-021', worktree: false, branch: false },
      expected: 'Press x again to cancel T-021',
    },
  ])('names $name', ({ preview, expected }) => {
    expect(cancelNotice(preview, 'x')).toBe(expected);
  });

  it('names the cancel key in effect', () => {
    expect(cancelNotice({ taskId: 'T-021', worktree: false, branch: false }, 'ctrl+x')).toBe(
      'Press ctrl+x again to cancel T-021'
    );
  });
});
