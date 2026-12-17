import { describe, expect, it } from 'vitest';

import { FactoryError } from '../../../engine/errors.js';
import { GitError } from '../../../git/git-error.js';
import { agentRun, EMPTY_CHANGE_SET, taskView } from '../../../testing/fake-factory-app.js';
import { changesKey, type ChangesRequest, readChangeSet } from './changes-read.js';

const RUN = agentRun('001-build', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T10:00:00.000Z' });

const REQUEST: ChangesRequest = {
  view: taskView('T-001', { status: 'running', runs: [RUN] }),
  head: 'abc',
  refresh: 0,
  worktree: { kind: 'read', changes: { committed: [], uncommitted: [], uncommittedFingerprint: 'f1' } },
};

describe('changesKey', () => {
  it('stays the same for the same request', () => {
    expect(changesKey(structuredClone(REQUEST))).toBe(changesKey(REQUEST));
  });

  it.each<{ name: string; next: Partial<ChangesRequest> }>([
    { name: 'the refresh count changes', next: { refresh: 1 } },
    {
      name: 'the Changes card shows an uncommitted edit',
      next: {
        worktree: {
          kind: 'read',
          changes: { committed: [], uncommitted: [{ path: 'a.ts', insertions: 1, deletions: 0 }] },
        },
      },
    },
    {
      name: 'only the content of uncommitted files changes',
      next: { worktree: { kind: 'read', changes: { committed: [], uncommitted: [], uncommittedFingerprint: 'f2' } } },
    },
    { name: 'HEAD moves', next: { head: 'def' } },
    { name: 'the worktree goes away', next: { head: undefined } },
    {
      name: 'a run ends',
      next: { view: taskView('T-001', { status: 'running', runs: [{ ...RUN, endedAt: '2026-01-01T11:00:00.000Z' }] }) },
    },
    { name: 'the task changes', next: { view: taskView('T-002', { status: 'running', runs: [RUN] }) } },
  ])('changes when $name', ({ next }) => {
    expect(changesKey({ ...REQUEST, ...next })).not.toBe(changesKey(REQUEST));
  });
});

describe('readChangeSet', () => {
  function failingWith(error: Error) {
    return { changeSet: () => Promise.reject(error) };
  }

  it('returns the change set', async () => {
    const app = { changeSet: () => Promise.resolve(EMPTY_CHANGE_SET) };

    expect(await readChangeSet(app, 'T-001')).toEqual({ kind: 'read', set: EMPTY_CHANGE_SET });
  });

  it.each([
    {
      name: "git's own words",
      error: new GitError(['diff', 'abc'], 'fatal: bad object abc\n'),
      message: 'fatal: bad object abc',
    },
    {
      name: 'the command when git printed nothing',
      error: new GitError(['diff', 'abc'], ' \n'),
      message: 'git diff abc failed: no output',
    },
    { name: "fac's message", error: new FactoryError('No task T-001'), message: 'No task T-001' },
  ])('reports a failure with $name', async ({ error, message }) => {
    expect(await readChangeSet(failingWith(error), 'T-001')).toEqual({ kind: 'failed', message, unexpected: false });
  });

  it('marks any other error as unexpected', async () => {
    expect(await readChangeSet(failingWith(new Error('no space left')), 'T-001')).toEqual({
      kind: 'failed',
      message: 'no space left',
      unexpected: true,
    });
  });
});
