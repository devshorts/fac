import { describe, expect, it, onTestFinished } from 'vitest';

import type { BranchCheckFailure } from '../../github/branch-checks.js';

import { DriverHarness } from '../../testing/driver-harness.js';

const RUN = { workflow: 'ci', commit: '1'.repeat(40), url: 'https://github.com/acme/app/actions/runs/1' };
const NEWEST = '2'.repeat(40);

/** A repo whose base branch reports what `failure` holds. */
class CheckedRepo {
  readonly asked: Array<{ branch: string; cwd: string }> = [];

  failure: BranchCheckFailure | undefined;

  readonly h = DriverHarness.create({
    workflow: { baseBranch: 'main', stages: [{ name: 'build', description: 'Build', run: 'true' }] },
    personas: [],
    branchChecks: {
      latestFailure: input => {
        this.asked.push(input);

        return Promise.resolve(this.failure);
      },
    },
  });

  constructor() {
    onTestFinished(() => this.h.dispose());
  }
}

describe('FactoryApp.baseBranchFailure', () => {
  it('names the task whose branch merged last', async () => {
    const repo = new CheckedRepo();
    repo.h.newTask('First');
    const task = repo.h.newTask('Second');
    repo.failure = { run: RUN, newest: { commit: NEWEST, headBranches: ['elsewhere', task.branch] } };

    expect(await repo.h.app.baseBranchFailure()).toEqual({
      branch: 'main',
      run: RUN,
      lastMerged: { kind: 'task', taskId: task.id, title: 'Second' },
    });

    expect(repo.asked).toEqual([{ branch: 'main', cwd: repo.h.repo.paths.repoRoot }]);
  });

  it('names the commit when no task has its branch', async () => {
    const repo = new CheckedRepo();
    repo.h.newTask('First');
    repo.failure = { run: RUN, newest: { commit: NEWEST, headBranches: ['elsewhere'] } };

    expect((await repo.h.app.baseBranchFailure())?.lastMerged).toEqual({ kind: 'commit', commit: NEWEST });
  });

  it('reports nothing while the checks pass', async () => {
    expect(await new CheckedRepo().h.app.baseBranchFailure()).toBeUndefined();
  });
});
