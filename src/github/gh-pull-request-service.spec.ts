import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { processEnvironment } from '../env/process.environment.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { GhStub, type GhStubOptions } from '../testing/gh-stub.js';
import { GhPullRequestService } from './gh-pull-request-service.js';

const BRANCH = 'factory/T-001-add-login';

describe('GhPullRequestService', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
  });

  function stub(options: GhStubOptions = {}): GhStub {
    const gh = GhStub.create(options);

    cleanups.push(() => {
      gh.remove();
    });

    return gh;
  }

  function service(pathEnv: string): GhPullRequestService {
    return new GhPullRequestService({
      launcher: new NodeProcessLauncher({ environment: processEnvironment() }),
      env: { PATH: pathEnv },
    });
  }

  it('returns the number gh prints for the branch', async () => {
    const gh = stub({ prNumber: 42 });

    const number = await service(gh.path()).numberFor({ branch: BRANCH, cwd: os.tmpdir() });

    expect(number).toBe(42);
    expect(gh.calls()).toEqual([`pr view ${BRANCH} --json number,state --jq "\\(.number) \\(.state)"`]);
  });

  it('returns undefined when gh finds no pull request', async () => {
    const gh = stub();

    const number = await service(gh.path()).numberFor({ branch: BRANCH, cwd: os.tmpdir() });

    expect(number).toBeUndefined();
  });

  it('returns undefined when gh is not on PATH', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-no-gh-'));

    cleanups.push(() => {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    });

    const number = await service(emptyDir).numberFor({ branch: BRANCH, cwd: os.tmpdir() });

    expect(number).toBeUndefined();
  });

  it.each(['OPEN', 'CLOSED', 'MERGED'] as const)('finds the %s pull request for the branch', async state => {
    const gh = stub({ prNumber: 42, prState: state });

    const pullRequest = await service(gh.path()).find({ branch: BRANCH, cwd: os.tmpdir() });

    expect(pullRequest).toEqual({ number: 42, state });
    expect(gh.calls()).toEqual([`pr view ${BRANCH} --json number,state --jq "\\(.number) \\(.state)"`]);
  });

  it('finds nothing when gh finds no pull request', async () => {
    const gh = stub();

    expect(await service(gh.path()).find({ branch: BRANCH, cwd: os.tmpdir() })).toBeUndefined();
  });

  it('finds nothing when gh is not on PATH', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-no-gh-'));

    cleanups.push(() => {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    });

    expect(await service(emptyDir).find({ branch: BRANCH, cwd: os.tmpdir() })).toBeUndefined();
  });

  it('closes a pull request with a comment', async () => {
    const gh = stub({ prNumber: 23 });

    await service(gh.path()).close({ number: 23, comment: 'Cancelled in fac: dup', cwd: os.tmpdir() });

    expect(gh.calls()).toEqual(['pr close 23 --comment Cancelled in fac: dup']);
  });

  it('throws a FactoryError when gh fails to close', async () => {
    const gh = stub({ prNumber: 23, failPrClose: true });

    const closing = service(gh.path()).close({ number: 23, comment: 'Cancelled in fac: dup', cwd: os.tmpdir() });

    await expect(closing).rejects.toThrow(FactoryError);
    await expect(closing).rejects.toThrow(/gh pr close 23 failed/);
  });

  it('sets a title', async () => {
    const gh = stub({ prNumber: 23 });

    await service(gh.path()).setTitle({ number: 23, title: 'New title', cwd: os.tmpdir() });

    expect(gh.calls()).toEqual(['pr edit 23 --title New title']);
  });

  it('throws a FactoryError when gh fails to edit', async () => {
    const gh = stub({ prNumber: 23, failPrEdit: true });

    const editing = service(gh.path()).setTitle({ number: 23, title: 'New title', cwd: os.tmpdir() });

    await expect(editing).rejects.toThrow(FactoryError);
    await expect(editing).rejects.toThrow('gh pr edit 23 failed: could not edit');
  });

  it('throws a FactoryError when gh is not on PATH', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-no-gh-'));

    cleanups.push(() => {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    });

    const closing = service(emptyDir).close({ number: 23, comment: 'Cancelled', cwd: os.tmpdir() });

    await expect(closing).rejects.toThrow(FactoryError);
  });
});
