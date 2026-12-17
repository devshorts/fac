import { createHash } from 'node:crypto';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import { processEnvironment } from '../env/process.environment.js';
import { stringContaining } from '../testing/asymmetric-matchers.js';
import { TempRepo } from '../testing/temp-repo.js';
import { GitError } from './git-error.js';
import { hashGitOutput } from './git-output-hash.js';

function repoRoot(): string {
  const repo = TempRepo.createUninitialized({ 'README.md': 'hello\n' });

  onTestFinished(() => {
    repo.remove();
  });

  return repo.root;
}

describe('hashGitOutput', () => {
  const env = processEnvironment();

  it("hashes git's output", async () => {
    const hash = await hashGitOutput(['show', 'HEAD:README.md'], { cwd: repoRoot(), env });

    expect(hash).toBe(createHash('sha256').update('hello\n').digest('hex'));
  });

  it("rejects with git's own words when git fails", async () => {
    const error: unknown = await hashGitOutput(['diff', 'no-such-ref', '--'], { cwd: repoRoot(), env }).catch(
      (reason: unknown) => reason
    );

    expect(error).toBeInstanceOf(GitError);
    expect(error).toMatchObject({ stderr: stringContaining('no-such-ref') });
  });

  it('rejects with GitError when git cannot start', async () => {
    const cwd = path.join(repoRoot(), 'gone');

    await expect(hashGitOutput(['status'], { cwd, env })).rejects.toThrow(GitError);
  });
});
