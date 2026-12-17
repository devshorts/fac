import { describe, expect, it, onTestFinished } from 'vitest';

import { processEnvironment } from '../env/process.environment.js';
import { ChangeFixtureRepo } from '../testing/change-fixture-repo.js';
import { CliGitService } from './cli-git-service.js';
import { remoteBaseRef } from './remote-base-ref.js';

function fixtureRepo(): ChangeFixtureRepo {
  const repo = new ChangeFixtureRepo();

  onTestFinished(() => {
    repo.dispose();
  });

  return repo;
}

function lookUp(cwd: string, baseBranch: string | undefined): string | undefined {
  return remoteBaseRef(new CliGitService(processEnvironment()), cwd, baseBranch);
}

describe('remoteBaseRef', () => {
  it('names the remote-tracking ref from the main checkout and from a worktree', () => {
    const repo = fixtureRepo();

    expect(lookUp(repo.root, 'main')).toBe('origin/main');
    expect(lookUp(repo.worktree, 'main')).toBe('origin/main');
  });

  it('is undefined when origin has no such branch, even if a local one exists', () => {
    const repo = fixtureRepo();

    expect(lookUp(repo.root, repo.branch)).toBeUndefined();
  });

  it('is undefined without a base branch', () => {
    const repo = fixtureRepo();

    expect(lookUp(repo.root, undefined)).toBeUndefined();
  });

  it('rethrows an error that does not come from git', () => {
    const failure = new TypeError('not a git failure');

    function revParse(): string {
      throw failure;
    }

    expect(() => remoteBaseRef({ revParse }, '/repo', 'main')).toThrow(failure);
  });
});
