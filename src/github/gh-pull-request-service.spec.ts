import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { processEnvironment } from '../env/process.environment.js';
import { CliGitService } from '../git/cli-git-service.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { GhStub, type GhStubOptions } from '../testing/gh-stub.js';
import { TempRepo } from '../testing/temp-repo.js';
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

  function repo(): TempRepo {
    const created = TempRepo.createUninitialized({ 'README.md': 'hello\n' });

    cleanups.push(() => {
      created.remove();
    });

    return created;
  }

  /** Root of a repo that has a git remote, so a failed lookup is not taken for "no pull request". */
  function rootWithRemote(): string {
    const created = repo();
    created.addBareOrigin();

    return created.root;
  }

  /** A PATH without gh. */
  function emptyPath(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-no-gh-'));

    cleanups.push(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    return dir;
  }

  function service(pathEnv: string): GhPullRequestService {
    return new GhPullRequestService({
      launcher: new NodeProcessLauncher({ environment: processEnvironment() }),
      git: new CliGitService(processEnvironment()),
      env: { PATH: pathEnv },
    });
  }

  it('returns the number gh prints for the branch', async () => {
    const gh = stub({ prNumber: 42 });

    const number = await service(gh.path()).numberFor({ branch: BRANCH, cwd: os.tmpdir() });

    expect(number).toBe(42);
    expect(gh.calls()).toEqual([`pr view ${BRANCH} --json number,state --jq "\\(.number) \\(.state)"`]);
  });

  it('numberFor returns undefined when gh finds no pull request', async () => {
    const gh = stub();

    expect(await service(gh.path()).numberFor({ branch: BRANCH, cwd: rootWithRemote() })).toBeUndefined();
  });

  it('numberFor returns undefined when the lookup fails', async () => {
    const gh = stub({ failPrView: true });

    expect(await service(gh.path()).numberFor({ branch: BRANCH, cwd: rootWithRemote() })).toBeUndefined();
  });

  it('numberFor returns undefined when gh is not on PATH', async () => {
    expect(await service(emptyPath()).numberFor({ branch: BRANCH, cwd: rootWithRemote() })).toBeUndefined();
  });

  it('numberFor returns undefined when the lookup fails outside a repo', async () => {
    const gh = stub({ failPrView: true });

    expect(await service(gh.path()).numberFor({ branch: BRANCH, cwd: os.tmpdir() })).toBeUndefined();
  });

  it.each(['OPEN', 'CLOSED', 'MERGED'] as const)('finds the %s pull request for the branch', async state => {
    const gh = stub({ prNumber: 42, prState: state });

    const pullRequest = await service(gh.path()).find({ branch: BRANCH, cwd: os.tmpdir() });

    expect(pullRequest).toEqual({ number: 42, state });
    expect(gh.calls()).toEqual([`pr view ${BRANCH} --json number,state --jq "\\(.number) \\(.state)"`]);
  });

  it('finds nothing when the branch has no pull request', async () => {
    const gh = stub();

    expect(await service(gh.path()).find({ branch: BRANCH, cwd: rootWithRemote() })).toBeUndefined();
  });

  it('throws a FactoryError with the reason gh gives when the lookup fails', async () => {
    const gh = stub({ failPrView: true });

    const finding = service(gh.path()).find({ branch: BRANCH, cwd: rootWithRemote() });

    await expect(finding).rejects.toThrow(FactoryError);
    await expect(finding).rejects.toThrow(`gh pr view ${BRANCH} failed: could not view`);
  });

  it('puts a reason that spans lines on one line', async () => {
    const gh = stub({ failPrView: 'To get started, please run:  gh auth login\nAlternatively, set GH_TOKEN.\n' });

    const finding = service(gh.path()).find({ branch: BRANCH, cwd: rootWithRemote() });

    await expect(finding).rejects.toThrow(
      `gh pr view ${BRANCH} failed: To get started, please run: gh auth login Alternatively, set GH_TOKEN.`
    );
  });

  it('throws a FactoryError when the lookup cannot start gh', async () => {
    const finding = service(emptyPath()).find({ branch: BRANCH, cwd: rootWithRemote() });

    await expect(finding).rejects.toThrow(FactoryError);
    await expect(finding).rejects.toThrow(`gh pr view ${BRANCH} failed: Could not start gh`);
  });

  it('throws a FactoryError when the lookup prints something else', async () => {
    const gh = stub({ prViewOutput: 'nonsense' });

    const finding = service(gh.path()).find({ branch: BRANCH, cwd: rootWithRemote() });

    await expect(finding).rejects.toThrow(FactoryError);
    await expect(finding).rejects.toThrow(`gh pr view ${BRANCH} failed: unexpected output "nonsense"`);
  });

  it('finds nothing in a repo without a remote, whether gh fails or is missing', async () => {
    const gh = stub({ failPrView: true });
    const { root } = repo();

    expect(await service(gh.path()).find({ branch: BRANCH, cwd: root })).toBeUndefined();
    expect(await service(emptyPath()).find({ branch: BRANCH, cwd: root })).toBeUndefined();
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
    const closing = service(emptyPath()).close({ number: 23, comment: 'Cancelled', cwd: os.tmpdir() });

    await expect(closing).rejects.toThrow(FactoryError);
  });
});
