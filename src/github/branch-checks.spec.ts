import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { TimerScheduler } from '../env/timer-scheduler.js';

import { processEnvironment } from '../env/process.environment.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { type GhChecksAnswers, GhChecksStub, type GhRun } from '../testing/gh-checks-stub.js';
import { ManualTimerScheduler } from '../testing/manual-timer-scheduler.js';
import { type BranchCheckFailure, GhBranchChecks } from './branch-checks.js';

const CI_ID = 457237518;
const ACTIVE = { id: CI_ID, state: 'active' };
const LINT = { workflowDatabaseId: 2, workflowName: 'lint' };
const NEWEST = '9'.repeat(40);
const { run } = GhChecksStub;

function stub(answers: GhChecksAnswers): GhChecksStub {
  const gh = GhChecksStub.create({ workflows: [ACTIVE], commit: NEWEST, headBranches: [], ...answers });

  onTestFinished(() => {
    gh.remove();
  });

  return gh;
}

function latestFailure(pathEnv: string, timers?: TimerScheduler): Promise<BranchCheckFailure | undefined> {
  const launcher = new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 200 });
  const checks = new GhBranchChecks({ launcher, env: { PATH: pathEnv }, ...(timers === undefined ? {} : { timers }) });

  return checks.latestFailure({ branch: 'main', cwd: os.tmpdir() });
}

describe('GhBranchChecks', () => {
  it('reports the failed run, the newest commit and the branches behind it', async () => {
    const failed = run('failure', '1');
    const gh = stub({ runs: [failed, run('success', '2')], headBranches: ['factory/T-001-a', 'other'] });

    expect(await latestFailure(gh.path())).toEqual({
      run: { workflow: 'ci', commit: failed.headSha, url: failed.url },
      newest: { commit: NEWEST, headBranches: ['factory/T-001-a', 'other'] },
    });

    expect(gh.calls()).toEqual([
      'run list --branch main --event push --status completed --limit 50 --json workflowDatabaseId,workflowName,conclusion,headSha,url',
      'workflow list --all --limit 200 --json id,state',
      'api repos/{owner}/{repo}/commits/main --jq .sha',
      `api repos/{owner}/{repo}/commits/${NEWEST}/pulls --jq .[].head.ref`,
    ]);
  });

  it.each<{ name: string; runs: GhRun[]; failed: string | undefined }>([
    { name: 'a failed run', runs: [run('failure', '1')], failed: '1' },
    { name: 'a run that timed out', runs: [run('timed_out', '1')], failed: '1' },
    { name: 'a run that could not start', runs: [run('startup_failure', '1')], failed: '1' },
    { name: 'a pass after a failure', runs: [run('success', '2'), run('failure', '1')], failed: undefined },
    { name: 'a cancelled run after a failure', runs: [run('cancelled', '2'), run('failure', '1')], failed: '1' },
    { name: 'a cancelled run after a pass', runs: [run('cancelled', '2'), run('success', '1')], failed: undefined },
    { name: 'no finished run', runs: [], failed: undefined },
    { name: 'another workflow that fails', runs: [run('success', '2'), run('failure', '1', LINT)], failed: '1' },
  ])('decides on $name', async ({ runs, failed }) => {
    const gh = stub({ runs, workflows: [ACTIVE, { id: LINT.workflowDatabaseId, state: 'active' }] });

    const failure = await latestFailure(gh.path());

    expect(failure?.run.commit).toBe(failed?.repeat(40));
  });

  it('asks for the runs only while the checks pass', async () => {
    const gh = stub({ runs: [run('success', '1')] });

    await latestFailure(gh.path());

    expect(gh.calls()).toHaveLength(1);
  });

  it.each([
    { name: 'is disabled', workflows: [{ id: CI_ID, state: 'disabled_manually' }] },
    { name: 'was deleted', workflows: [] },
  ])('ignores a failure of a workflow that $name', async ({ workflows }) => {
    const gh = stub({ runs: [run('failure', '1')], workflows });

    expect(await latestFailure(gh.path())).toBeUndefined();
  });

  it('keeps the failure and names its own commit when gh answers nothing else', async () => {
    const failed = run('failure', '1');
    const gh = GhChecksStub.create({ runs: [failed] });

    onTestFinished(() => {
      gh.remove();
    });

    expect(await latestFailure(gh.path())).toEqual({
      run: { workflow: 'ci', commit: failed.headSha, url: failed.url },
      newest: { commit: failed.headSha, headBranches: [] },
    });
  });

  it('reports nothing when gh does not answer within 5 seconds', async () => {
    const gh = stub({ runs: [run('failure', '1')] });
    gh.hang();
    const timers = new ManualTimerScheduler();

    const failure = latestFailure(gh.path(), timers);
    await vi.waitUntil(() => gh.calls().length === 1, { timeout: 5000 });
    timers.advance(5000);

    expect(await failure).toBeUndefined();
    expect(timers.pendingCount).toBe(0);
  });

  it('reports nothing when gh is not on PATH', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-no-gh-'));

    onTestFinished(() => {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    });

    expect(await latestFailure(emptyDir)).toBeUndefined();
  });
});
