import { describe, expect, it, vi } from 'vitest';

import type { WorktreeChanges } from '../../git/git-service.js';
import { GitError } from '../../git/cli-git-service.js';
import { agentRun, taskView } from '../../testing/fake-factory-app.js';
import { ChangeSizeMemo } from './change-size-memo.js';

const CHANGES: WorktreeChanges = { committed: [{ path: 'a.ts', insertions: 3, deletions: 1 }], uncommitted: [] };
const RUN = agentRun('r1', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T10:00:00.000Z' });

function countingApp() {
  return { worktreeChanges: vi.fn<(taskId: string) => WorktreeChanges | undefined>(() => CHANGES) };
}

describe('ChangeSizeMemo', () => {
  it('reads git once while the task, its ended runs and the refresh count stay the same', () => {
    const app = countingApp();
    const memo = new ChangeSizeMemo();
    const view = taskView('T-001', { status: 'running', runs: [RUN] });

    const first = memo.read(app, view, 0);
    const second = memo.read(app, { ...view }, 0);

    expect(app.worktreeChanges).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(first).toEqual({ committed: { files: 1, insertions: 3, deletions: 1 }, uncommitted: { files: 0, insertions: 0, deletions: 0 } });
  });

  it('reads again when a run ends, the refresh count changes or another task is selected', () => {
    const app = countingApp();
    const memo = new ChangeSizeMemo();

    memo.read(app, taskView('T-001', { status: 'running', runs: [RUN] }), 0);
    memo.read(app, taskView('T-001', { status: 'running', runs: [{ ...RUN, endedAt: '2026-01-01T10:10:00.000Z' }] }), 0);
    memo.read(app, taskView('T-001', { status: 'running', runs: [{ ...RUN, endedAt: '2026-01-01T10:10:00.000Z' }] }), 1);
    memo.read(app, taskView('T-002', { status: 'running', runs: [] }), 1);

    expect(app.worktreeChanges.mock.calls.map(([taskId]) => taskId)).toEqual(['T-001', 'T-001', 'T-001', 'T-002']);
  });

  it('reads a git failure or a missing worktree as unknown, without retrying until the key changes', () => {
    const failing = { worktreeChanges: vi.fn<(taskId: string) => WorktreeChanges | undefined>(() => { throw new GitError(['diff'], 'bad'); }) };
    const memo = new ChangeSizeMemo();
    const view = taskView('T-001', { status: 'done' });

    expect(memo.read(failing, view, 0)).toBeUndefined();
    expect(memo.read(failing, view, 0)).toBeUndefined();
    expect(failing.worktreeChanges).toHaveBeenCalledTimes(1);
    expect(new ChangeSizeMemo().read({ worktreeChanges: () => undefined }, view, 0)).toBeUndefined();
  });
});
