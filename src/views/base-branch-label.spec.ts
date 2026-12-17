import { describe, expect, it } from 'vitest';

import { baseBranchFailureLabel } from './base-branch-label.js';

const RUN = { workflow: 'ci', commit: '1a2b3c4d5e6f', url: 'https://github.com/acme/app/actions/runs/1' };

describe('baseBranchFailureLabel', () => {
  it('names the task that merged last without blaming it', () => {
    const lastMerged = { kind: 'task', taskId: 'T-073', title: 'Focus each panel' } as const;

    expect(baseBranchFailureLabel({ branch: 'main', run: RUN, lastMerged })).toEqual({
      lead: 'main fails its checks.',
      detail: 'Merged last (may not be the cause): T-073 Focus each panel. Failed run: ci on 1a2b3c4.',
      runUrl: RUN.url,
    });
  });

  it('names the newest commit when no task matches', () => {
    const lastMerged = { kind: 'commit', commit: '5d6e7f8a9b0c' } as const;

    expect(baseBranchFailureLabel({ branch: 'main', run: RUN, lastMerged }).detail).toBe(
      'Newest commit 5d6e7f8: no task found. Failed run: ci on 1a2b3c4.'
    );
  });
});
