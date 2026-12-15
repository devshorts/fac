import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { GhStub } from '../testing/gh-stub.js';
import { GhPullRequestLookup } from './gh-pull-request-lookup.js';

const BRANCH = 'factory/T-001-add-login';

describe('GhPullRequestLookup', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  function stub(options: { prNumber?: number } = {}): GhStub {
    const gh = GhStub.create(options);
    cleanups.push(() => gh.remove());
    return gh;
  }

  function lookup(pathEnv: string): GhPullRequestLookup {
    return new GhPullRequestLookup({ launcher: new NodeProcessLauncher(), env: { PATH: pathEnv } });
  }

  it('returns the number gh prints for the branch', async () => {
    const gh = stub({ prNumber: 42 });

    const number = await lookup(gh.path()).numberFor({ branch: BRANCH, cwd: os.tmpdir() });

    expect(number).toBe(42);
    expect(gh.calls()).toEqual([`pr view ${BRANCH} --json number --jq .number`]);
  });

  it('returns undefined when gh finds no pull request', async () => {
    const gh = stub();

    const number = await lookup(gh.path()).numberFor({ branch: BRANCH, cwd: os.tmpdir() });

    expect(number).toBeUndefined();
  });

  it('returns undefined when gh is not on PATH', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-no-gh-'));
    cleanups.push(() => fs.rmSync(emptyDir, { recursive: true, force: true }));

    const number = await lookup(emptyDir).numberFor({ branch: BRANCH, cwd: os.tmpdir() });

    expect(number).toBeUndefined();
  });
});
