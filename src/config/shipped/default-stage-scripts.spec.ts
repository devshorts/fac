import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  BASE_COMMITS_PREFIX,
  CONFLICT_INSTRUCTION,
  parseRebaseConflict,
  REBASE_CONFLICT_PREFIX,
  type RebaseConflict,
} from '../../engine/driver/branches/rebase-conflict.js';
import { parseBlockedReason } from '../../engine/signals/blocked-report.js';
import { BrokenGitSetup } from '../../testing/broken-git-setup.js';
import { BuiltCli } from '../../testing/built-cli.js';
import { SCOPE_FOLDERS, ScopeFixture } from '../../testing/scope-fixture.js';
import { StageScriptRepo } from '../../testing/stage-script-repo.js';
import { scopedFileName } from '../personas/scoped-persona.js';

const BRANCH = 'factory/T-001-a';
const CONFLICT_HEADER = `${REBASE_CONFLICT_PREFIX} ${BRANCH} does not rebase cleanly onto origin/main`;

const CONFLICT: Record<keyof RebaseConflict, unknown> = {
  files: ['notes.md', 'shared.txt'],
  report: [
    CONFLICT_INSTRUCTION,
    expect.stringMatching(new RegExp(`^${CONFLICT_HEADER}`)),
    'notes.md',
    'shared.txt',
    expect.stringMatching(new RegExp(`^${BASE_COMMITS_PREFIX}main`)),
    expect.stringMatching(/^[0-9a-f]{7,} other task$/),
  ],
};

const ALL_CHECKS_CALL = `pr checks ${BRANCH}`;
const REQUIRED_CHECKS_CALL = `${ALL_CHECKS_CALL} --required`;
const CHECK_RUN = 'echo run >> "$FAC_TASK_DIR/checks.log"';
const PUSH_EMPTY_COMMIT = 'git push -q origin "$(git commit-tree origin/main^{tree} -p origin/main -m moved):main"';
const CLOSING = 'Task T-001: the full plan lives in the task folder, .factory/tasks/T-001/.';
const STRUCTURE_FOLLOWUPS = '1. src/token.ts:8: repeats parseToken. Reuse it.\n';
const FOLLOWUPS = '1. src/login.ts:12: the "retry" loop never backs off. Fix: wait $DELAY between tries.\n';
const ARTIFACT_URL = 'https://claude.ai/artifact/design-board';

let cli: BuiltCli;
let stage: StageScriptRepo;

beforeAll(() => {
  cli = BuiltCli.build();
}, 60_000);

afterAll(() => {
  cli.remove();
});

beforeEach(() => {
  stage = StageScriptRepo.create({
    branch: BRANCH,
    files: { 'shared.txt': 'line one\n', 'notes.md': 'note one\n' },
    cliArgv: cli.argv,
  });
});

afterEach(() => {
  stage.remove();
});

function commitConflictingChanges(): void {
  stage.commitOnBranch({ files: { 'shared.txt': 'task change\n', 'notes.md': 'task note\n' }, message: 'task change' });

  stage.repo.advanceOriginMain({
    files: { 'shared.txt': 'main change\n', 'notes.md': 'main note\n' },
    message: 'other task',
  });
}

function commitCleanChanges(): void {
  stage.commitOnBranch({ files: { 'feature.txt': 'feature\n' }, message: 'add feature' });
}

function commitChangesThatConflictOnlyOneByOne(): void {
  stage.commitOnBranch({ files: { 'shared.txt': 'task change\n' }, message: 'task change' });
  stage.commitOnBranch({ files: { 'shared.txt': 'main change\n', 'feature.txt': 'feature\n' }, message: 'match main' });

  stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });
}

function commitsSinceOriginMain(): number {
  return Number(stage.repo.git('rev-list', '--count', `${stage.repo.originGit('rev-parse', 'main')}..HEAD`));
}

function descendsFromOriginMain(): boolean {
  const originMain = stage.repo.originGit('rev-parse', 'main');
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', originMain, 'HEAD'], { cwd: stage.repo.root });

    return true;
  } catch {
    return false;
  }
}

/** The one way the merge stage may merge: only the commit it checked. */
function mergeCall(): string {
  return `pr merge ${BRANCH} --squash --match-head-commit ${stage.head()}`;
}

function mergeCalls(): string[] {
  return stage.gh.calls().filter(call => call.startsWith('pr merge'));
}

/** How often the merge stage asked for every check, required or not. */
function allChecksCalls(): number {
  return stage.gh.calls().filter(call => call === ALL_CHECKS_CALL).length;
}

/** How often the check ran; each check in these tests starts with CHECK_RUN. */
function checkRuns(): number {
  const log = stage.taskFile('checks.log');

  return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0;
}

describe('shipped pr stage', () => {
  it('fails with every conflicting file in the output tail and restores the branch', async () => {
    commitConflictingChanges();
    const before = stage.head();

    const result = await stage.runStage('pr');

    expect(result.exitCode).not.toBe(0);
    expect(parseRebaseConflict(result.tail)).toEqual(CONFLICT);
    expect(stage.isRebaseInProgress()).toBe(false);
    expect(stage.repo.git('status')).not.toContain('rebase in progress');
    expect(stage.head()).toBe(before);
    expect(stage.gh.calls()).toEqual([]);
    expect(stage.repo.originGit('branch', '--list', BRANCH)).toBe('');
  });

  it('rebases a branch whose commits conflict one by one but not together', async () => {
    commitChangesThatConflictOnlyOneByOne();

    const result = await stage.runStage('pr');

    expect(result.exitCode).toBe(0);
    expect(descendsFromOriginMain()).toBe(true);
    expect(commitsSinceOriginMain()).toBe(1);
    expect(stage.repo.originGit('rev-parse', BRANCH)).toBe(stage.head());
  });

  it('squashes a branch of several commits into one before it reports a conflict', async () => {
    stage.commitOnBranch({ files: { 'shared.txt': 'task change\n' }, message: 'task change' });
    stage.commitOnBranch({ files: { 'notes.md': 'task note\n' }, message: 'task note' });

    stage.repo.advanceOriginMain({
      files: { 'shared.txt': 'main change\n', 'notes.md': 'main note\n' },
      message: 'other task',
    });

    const treeBefore = stage.repo.git('rev-parse', 'HEAD^{tree}');

    const result = await stage.runStage('pr');

    expect(result.exitCode).not.toBe(0);
    expect(parseRebaseConflict(result.tail)).toEqual(CONFLICT);
    expect(stage.isRebaseInProgress()).toBe(false);
    expect(stage.repo.git('rev-parse', 'HEAD^{tree}')).toBe(treeBefore);
    expect(stage.repo.git('rev-list', '--count', 'HEAD^..HEAD')).toBe('1');
    expect(stage.repo.git('merge-base', 'HEAD', 'main')).toBe(stage.repo.git('rev-parse', 'HEAD^'));
  });

  it('rebases onto the new main tip and force-pushes over an older push', async () => {
    commitCleanChanges();
    stage.repo.git('push', '-q', '--set-upstream', 'origin', BRANCH);
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });
    const before = stage.head();

    const result = await stage.runStage('pr');

    expect(result.exitCode).toBe(0);
    expect(stage.head()).not.toBe(before);
    expect(descendsFromOriginMain()).toBe(true);
    expect(stage.repo.originGit('rev-parse', BRANCH)).toBe(stage.head());
    expect(stage.gh.calls()).toContainEqual(expect.stringContaining(`pr view ${BRANCH} --json state,url`));
    expect(stage.gh.calls().some(call => call.startsWith(`pr create --head ${BRANCH} --base main`))).toBe(true);
  });

  it('rebases unsigned when signing fails and unsigned commits are allowed', async () => {
    commitCleanChanges();
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });
    new BrokenGitSetup(stage.repo).failSigning();

    const result = await stage.runStage('pr', { allowUnsignedCommits: 'true' });

    expect(result.exitCode).toBe(0);
    expect(descendsFromOriginMain()).toBe(true);
    expect(stage.repo.originGit('rev-parse', BRANCH)).toBe(stage.head());
  });

  it('fails when signing fails and unsigned commits are not allowed', async () => {
    commitCleanChanges();
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });
    new BrokenGitSetup(stage.repo).failSigning();

    const result = await stage.runStage('pr');

    expect(result.exitCode).not.toBe(0);
    expect(stage.repo.originGit('branch', '--list', BRANCH)).toBe('');
  });

  it('pushes a branch that origin has never seen', async () => {
    commitCleanChanges();
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });

    const result = await stage.runStage('pr');

    expect(result.exitCode).toBe(0);
    expect(descendsFromOriginMain()).toBe(true);
    expect(stage.repo.originGit('rev-parse', BRANCH)).toBe(stage.head());
  });
});

describe('shipped pr stage with nothing to push', () => {
  const NOTHING =
    `nothing to push: ${BRANCH} has no commits ahead of main; run fac done T-001 --reason "<why>" ` +
    'if no change is needed, or fac cancel T-001';

  const BLOCKED = { exitCode: 1, reason: NOTHING, pushed: '', ghCalls: [] };

  async function runPr() {
    const { exitCode, tail } = await stage.runStage('pr');

    return {
      exitCode,
      reason: parseBlockedReason(tail),
      pushed: stage.repo.originGit('branch', '--list', BRANCH),
      ghCalls: stage.gh.calls(),
    };
  }

  it('blocks on a branch without commits', async () => {
    expect(await runPr()).toEqual(BLOCKED);
  });

  it('blocks when origin main already has every commit of the branch', async () => {
    commitCleanChanges();
    stage.repo.git('push', '-q', 'origin', `${BRANCH}:main`);

    expect(await runPr()).toEqual(BLOCKED);
  });
});

describe('shipped pr stage pull request', () => {
  it('keeps the open pull request', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });

    const result = await stage.runStage('pr');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls().some(call => call.startsWith('pr create'))).toBe(false);
    expect(result.tail).toContain('https://example.invalid/pr/7');
    expect(result.tail).toContain('pull request already exists');
  });

  it.each(['MERGED', 'CLOSED'] as const)('opens a new pull request when the last one is %s', async prState => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, prState });

    const result = await stage.runStage('pr');

    expect(result.exitCode).toBe(0);

    expect(stage.gh.calls()).toContainEqual(
      expect.stringContaining(`pr create --head ${BRANCH} --base main --title Add login`)
    );
  });
});

describe('shipped pr stage of a stacked task', () => {
  const BELOW = 'factory/T-091-below';

  function stackedStage(): StageScriptRepo {
    const stacked = StageScriptRepo.create({
      branch: BRANCH,
      files: { 'shared.txt': 'line one\n' },
      cliArgv: cli.argv,
      stackedOn: { id: 'T-091', branch: BELOW },
    });

    onTestFinished(() => {
      stacked.remove();
    });

    stacked.commitOnBranch({ files: { 'feature.txt': 'feature\n' }, message: 'add feature' });

    return stacked;
  }

  it('links a stacked pull request after it opens it', async () => {
    const stacked = stackedStage();
    stacked.gh.update({ prNumbers: { [BELOW]: 7, [BRANCH]: 8 }, prState: 'OPEN' });
    stacked.gh.hidePullRequestUntilCreated(BRANCH);

    const result = await stacked.runStage('pr');

    expect(result.exitCode).toBe(0);
    const writes = stacked.gh.calls().filter(call => /^(?:pr create|stack)/.test(call));
    expect(writes).toEqual([expect.stringContaining(`--base ${BELOW}`), 'stack link --base main 7 8']);
    expect(result.tail).toContain('Linked #7, #8 as a stack.');
    expect(stacked.gh.bodies().at(-1)).toContain('Part of T-090: Add accounts\n\n- Below: #7 (T-091: Add sessions)');
  });

  it('keeps the base branch below and says so when the stack cannot be linked', async () => {
    const stacked = stackedStage();
    stacked.gh.update({ prNumbers: { [BELOW]: 7, [BRANCH]: 8 }, failStackLink: 'stacks are not enabled' });
    stacked.gh.hidePullRequestUntilCreated(BRANCH);

    const result = await stacked.runStage('pr');

    expect(result.exitCode).toBe(0);
    expect(result.tail).toContain('The stack was not linked: gh stack link failed: stacks are not enabled');
    expect(stacked.gh.calls()).toContainEqual(expect.stringMatching(new RegExp(`^pr create .*--base ${BELOW} `)));
  });

  it('does not push over commits that a plain fetch brought in', async () => {
    const stacked = stackedStage();
    stacked.repo.git('push', '-q', '--set-upstream', 'origin', BRANCH);
    const unseen = stacked.repo.advanceOriginBranch(BRANCH, { files: { 'web.txt': 'edit\n' }, message: 'edit' });
    stacked.repo.git('fetch', '-q', 'origin');

    const result = await stacked.runStage('pr');

    expect(result.exitCode).not.toBe(0);
    expect(stacked.repo.originGit('rev-parse', BRANCH)).toBe(unseen);
  });
});

describe('shipped pr stage of a task without a stack', () => {
  it('neither links nor edits a pull request', async () => {
    commitCleanChanges();

    const result = await stage.runStage('pr');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls().filter(call => /^(?:stack|pr edit)/.test(call))).toEqual([]);
  });
});

describe('shipped pr stage push', () => {
  it('blocks when the push is rejected by a hook', async () => {
    commitCleanChanges();
    const setup = new BrokenGitSetup(stage.repo);
    setup.rejectHook('pre-push', 'push tests failed');

    const result = await stage.runStage('pr');

    expect(result.exitCode).not.toBe(0);
    expect(parseBlockedReason(result.tail)).toMatch(/^git push failed: error: failed to push some refs/);
    expect(setup.attempts()).toBe(1);
    expect(stage.gh.calls()).toEqual([]);
  });
});

describe('shipped pr stage body', () => {
  it('posts pr-description.md and none of a 100 KB plan', async () => {
    commitCleanChanges();
    const marker = 'PLAN-ONLY-MARKER line of the full plan\n';
    stage.writeTaskFile('plan.md', marker.repeat(Math.ceil(100_000 / marker.length)));
    stage.writeTaskFile('pr-description.md', 'We add login so users can sign in.\n');

    const result = await stage.runStage('pr');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.bodies()).toHaveLength(1);
    expect(stage.gh.bodies()[0]).toContain('We add login so users can sign in.');
    expect(stage.gh.bodies()[0]).not.toContain('PLAN-ONLY-MARKER');
  });

  it("falls back to the brief's first paragraph", async () => {
    commitCleanChanges();
    stage.writeTaskFile('brief.md', '# T\n\n## Problem\nLead.\n\n## Scope\nX');

    const result = await stage.runStage('pr');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.bodies()).toEqual([`Lead.\n\n${CLOSING}\n`]);
    expect(stage.gh.calls().find(call => call.startsWith('pr create'))).toMatch(/--body-file \S+$/);
  });

  it('lists the artifact.json link under Artifacts', async () => {
    commitCleanChanges();
    stage.writeTaskFile('artifact.json', JSON.stringify({ url: ARTIFACT_URL, recordedAt: '2026-12-14T00:00:00.000Z' }));

    await stage.runStage('pr');

    expect(stage.gh.bodies()[0]).toContain(`## Artifacts\n\n- ${ARTIFACT_URL}\n`);
  });

  it('has no Artifacts heading without artifact links', async () => {
    commitCleanChanges();

    await stage.runStage('pr');

    expect(stage.gh.bodies()[0]).not.toContain('## Artifacts');
  });

  it('stops before gh pr create when the body cannot be built', async () => {
    commitCleanChanges();
    stage.removeTaskFile('brief.md');

    const result = await stage.runStage('pr');

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.join('\n')).toContain('T-001 has neither pr-description.md nor brief.md');
    expect(stage.gh.calls().some(call => call.startsWith('pr create'))).toBe(false);
  });
});

describe('shipped merge stage', () => {
  it('fails on conflict without calling gh pr merge and leaves HEAD and worktree unchanged', async () => {
    commitConflictingChanges();
    stage.gh.update({ prNumber: 7 });
    const before = stage.head();
    const worktreesBefore = stage.repo.git('worktree', 'list', '--porcelain');

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(parseRebaseConflict(result.tail)).toEqual(CONFLICT);
    expect(mergeCalls()).toEqual([]);
    expect(stage.head()).toBe(before);
    expect(stage.repo.git('status', '--porcelain')).toBe('');
    expect(stage.isRebaseInProgress()).toBe(false);
    expect(stage.repo.git('worktree', 'list', '--porcelain')).toBe(worktreesBefore);
  });

  it('still fails on conflict when vars.skipMergeChecks is true', async () => {
    commitConflictingChanges();
    stage.gh.update({ prNumber: 7 });

    const result = await stage.runStage('merge', { skipMergeChecks: 'true' });

    expect(result.exitCode).not.toBe(0);
    expect(parseRebaseConflict(result.tail)).toEqual(CONFLICT);
    expect(mergeCalls()).toEqual([]);
  });

  it('fails with the gh error when the pull request cannot be read', async () => {
    commitCleanChanges();

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(stage.gh.calls().some(call => call.startsWith('pr merge'))).toBe(false);
    expect(result.tail.join('\n')).toContain('no pull requests found');
  });

  it('merges a branch whose commits conflict one by one but not together, without changing it', async () => {
    commitChangesThatConflictOnlyOneByOne();
    stage.gh.update({ prNumber: 7 });
    const before = stage.head();

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(mergeCalls()).toEqual([mergeCall()]);
    expect(stage.head()).toBe(before);
  });
});

describe('shipped merge stage check', () => {
  const OTHER_TASK = { files: { 'other.txt': 'other\n' }, message: 'other task' };

  function baseLabel(): string {
    return `origin/main (${stage.repo.git('rev-parse', '--short', 'origin/main')})`;
  }

  it('merges without a check when the base has not moved and CI passed', async () => {
    stage.gh.update({ prNumber: 7 });
    commitCleanChanges();

    const result = await stage.runStage('merge', { check: CHECK_RUN });

    expect(result.exitCode).toBe(0);
    expect(checkRuns()).toBe(0);

    expect(stage.gh.calls().filter(call => !call.startsWith('pr view'))).toEqual([
      REQUIRED_CHECKS_CALL,
      ALL_CHECKS_CALL,
      mergeCall(),
    ]);
  });

  it('checks once when the branch holds the base tip but no checks are reported', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'none' });

    const result = await stage.runStage('merge', { check: CHECK_RUN });

    expect(result.exitCode).toBe(0);
    expect(checkRuns()).toBe(1);
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('checks the combination in a prepared worktree before it merges a branch behind the base', async () => {
    stage.gh.update({ prNumber: 7 });
    commitCleanChanges();
    stage.repo.advanceOriginMain(OTHER_TASK);
    const before = stage.head();
    const worktreesBefore = stage.repo.git('worktree', 'list', '--porcelain');

    const result = await stage.runStage('merge', {
      setup: 'touch "$FAC_WORKTREE/installed"',
      check: `${CHECK_RUN} && ls feature.txt other.txt installed && ! grep -s "pr merge" "${stage.gh.binDir}/calls.log"`,
    });

    expect(result.exitCode).toBe(0);
    expect(result.tail).toContain(`checking ${BRANCH} merged with ${baseLabel()}`);
    expect(checkRuns()).toBe(1);
    expect(mergeCalls()).toEqual([mergeCall()]);
    expect(stage.head()).toBe(before);
    expect(stage.repo.git('status', '--porcelain')).toBe('');
    expect(stage.repo.git('worktree', 'list', '--porcelain')).toBe(worktreesBefore);
  });

  it('checks again when the base moves during the check', async () => {
    stage.gh.update({ prNumber: 7 });
    commitCleanChanges();
    stage.repo.advanceOriginMain(OTHER_TASK);

    const result = await stage.runStage('merge', {
      check: `${CHECK_RUN}; [ "$(wc -l < "$FAC_TASK_DIR/checks.log")" -gt 1 ] || ${PUSH_EMPTY_COMMIT}`,
    });

    expect(result.exitCode).toBe(0);
    expect(checkRuns()).toBe(2);
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('reports a combination that fails although the base passes', async () => {
    stage.gh.update({ prNumber: 7 });
    commitCleanChanges();
    stage.repo.advanceOriginMain(OTHER_TASK);

    const result = await stage.runStage('merge', {
      check: `${CHECK_RUN}; if [ -e feature.txt ] && [ -e other.txt ]; then echo "they clash"; exit 1; fi; echo "base passes"`,
    });

    expect(result.exitCode).not.toBe(0);
    expect(checkRuns()).toBe(2);
    expect(mergeCalls()).toEqual([]);

    expect(result.tail.slice(result.tail.indexOf('they clash'))).toEqual([
      'they clash',
      `the check failed; checking ${baseLabel()} on its own`,
      `merge check failed: ${BRANCH} merged with ${baseLabel()} fails setup, vars.mergeCheck or vars.check; commits on origin/main since the merge base:`,
      expect.stringMatching(/^[0-9a-f]{7,} other task$/),
    ]);

    expect(parseBlockedReason(result.tail)).toBeUndefined();
    expect(parseRebaseConflict(result.tail)).toBeUndefined();
  });

  it('blocks the task when the base fails on its own', async () => {
    stage.gh.update({ prNumber: 7 });
    commitCleanChanges();
    stage.repo.advanceOriginMain({ files: { 'broken.txt': 'broken\n' }, message: 'other task' });

    const result = await stage.runStage('merge', {
      check: 'if [ -e broken.txt ]; then echo "main is broken"; exit 1; fi',
    });

    expect(result.exitCode).not.toBe(0);
    expect(mergeCalls()).toEqual([]);

    expect(parseBlockedReason(result.tail)).toBe(
      `${baseLabel()} fails setup, vars.mergeCheck or vars.check on its own; repair it`
    );

    expect(result.tail.filter(line => line === 'main is broken')).toHaveLength(2);
    expect(result.tail.join('\n')).not.toContain('merge check failed:');
  });

  it('reports a conflict that only the merge finds', async () => {
    stage.gh.update({ prNumber: 7 });
    stage.commitOnBranch({ files: { 'shared.txt': 'line two\n' }, message: 'same as main' });
    stage.commitOnBranch({ files: { 'shared.txt': 'line three\n' }, message: 'task change' });
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'line two\n' }, message: 'other task' });

    const result = await stage.runStage('merge', { check: CHECK_RUN });

    expect(result.exitCode).not.toBe(0);
    expect(parseRebaseConflict(result.tail)?.files).toEqual(['shared.txt']);
    expect(checkRuns()).toBe(0);
    expect(mergeCalls()).toEqual([]);
  });

  it.each([
    { name: 'empty', check: '' },
    { name: 'only spaces', check: '  ' },
  ])('merges and says that nothing checked the combination when vars.check is $name', async ({ check }) => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'none' });
    stage.repo.advanceOriginMain(OTHER_TASK);

    const result = await stage.runStage('merge', { check });

    expect(result.exitCode).toBe(0);

    expect(result.tail).toContain(
      `vars.mergeCheck and vars.check are empty, so nothing checked ${BRANCH} together with origin/main`
    );

    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('merges without running the checks when vars.skipMergeChecks is true, CI passed and the base moved', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.repo.advanceOriginMain(OTHER_TASK);

    const result = await stage.runStage('merge', { check: CHECK_RUN, skipMergeChecks: 'true' });

    expect(result.exitCode).toBe(0);
    expect(checkRuns()).toBe(0);

    expect(result.tail).toContain(
      `vars.skipMergeChecks is true and CI passed, so nothing checked ${BRANCH} together with origin/main beyond conflicts`
    );

    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('still checks the combination when vars.skipMergeChecks is true but no CI checks are reported', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'none' });
    stage.repo.advanceOriginMain(OTHER_TASK);

    const result = await stage.runStage('merge', { check: CHECK_RUN, skipMergeChecks: 'true' });

    expect(result.exitCode).toBe(0);
    expect(checkRuns()).toBe(1);
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('leaves the checkout alone and does not merge when it gets no temp directory', async () => {
    stage.gh.update({ prNumber: 7 });
    commitCleanChanges();
    fs.writeFileSync(`${stage.gh.binDir}/mktemp`, '#!/bin/sh\nexit 1\n', { mode: 0o755 });

    const result = await stage.runStage('merge', { check: CHECK_RUN });

    expect(result.exitCode).not.toBe(0);
    expect(fs.existsSync(`${stage.repo.root}/feature.txt`)).toBe(true);
    expect(mergeCalls()).toEqual([]);
  });

  it('does not merge once its driver is gone', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'none' });

    const driver = stage.startUnderDriver('merge', {
      check: `${CHECK_RUN}; while [ -d "$FAC_TASK_DIR" ] && [ ! -e "$FAC_TASK_DIR/finish" ]; do sleep 0.05; done`,
    });

    let output = '';
    driver.stderr?.on('data', chunk => (output += String(chunk)));
    await vi.waitUntil(() => checkRuns() === 1, { timeout: 15_000 });

    const closed = once(driver, 'close');
    driver.kill('SIGKILL');
    stage.writeTaskFile('finish', '');
    await closed;

    expect(output).toContain('the driver is gone; not merging');
    expect(mergeCalls()).toEqual([]);
  });
});

describe('shipped merge stage vars.updateBranch', () => {
  const OTHER_TASK = { files: { 'other.txt': 'other\n' }, message: 'other task' };
  const UPDATE_CALL = `pr update-branch ${BRANCH}`;

  function pushBranch(): void {
    stage.repo.git('push', '-q', 'origin', BRANCH);
    stage.gh.update({ prNumber: 7, squashMerges: true });
    stage.gh.skipSleeps();
  }

  function updateCalls(): string[] {
    return stage.gh.calls().filter(call => call.startsWith(UPDATE_CALL));
  }

  function originBranchHead(): string {
    return stage.repo.originGit('rev-parse', BRANCH);
  }

  function mergeCallOf(sha: string): string {
    return `pr merge ${BRANCH} --squash --match-head-commit ${sha}`;
  }

  it('merges the updated head after GitHub updates the branch', async () => {
    commitCleanChanges();
    pushBranch();
    stage.repo.advanceOriginMain(OTHER_TASK);

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'merge' });

    expect(result.exitCode).toBe(0);
    expect(checkRuns()).toBe(0);
    expect(updateCalls()).toEqual([UPDATE_CALL]);
    expect(originBranchHead()).not.toBe(stage.head());
    expect(mergeCalls()).toEqual([mergeCallOf(originBranchHead())]);
    expect(stage.repo.originGit('ls-tree', '--name-only', 'main')).toContain('other.txt');
    expect(stage.repo.originGit('ls-tree', '--name-only', 'main')).toContain('feature.txt');
  });

  it('passes --rebase when vars.updateBranch is rebase', async () => {
    commitCleanChanges();
    pushBranch();
    stage.repo.advanceOriginMain(OTHER_TASK);

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'rebase' });

    expect(result.exitCode).toBe(0);
    expect(updateCalls()).toEqual([`${UPDATE_CALL} --rebase`]);
  });

  it('fails at once on an unknown value', async () => {
    commitCleanChanges();
    pushBranch();
    stage.repo.advanceOriginMain(OTHER_TASK);

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'squash' });

    expect(result.exitCode).not.toBe(0);
    expect(result.tail).toContain("vars.updateBranch must be empty, merge or rebase, not 'squash'");
    expect(updateCalls()).toEqual([]);
    expect(mergeCalls()).toEqual([]);
  });

  it('waits for pending checks on the updated head', async () => {
    commitCleanChanges();
    pushBranch();
    stage.repo.advanceOriginMain(OTHER_TASK);
    stage.gh.onUpdateBranch('echo 2 > "$dir/pending-checks"');

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'merge' });

    expect(result.exitCode).toBe(0);
    const calls = stage.gh.calls();
    const lastChecks = calls.findLastIndex(call => call.startsWith(ALL_CHECKS_CALL));
    expect(calls.findIndex(call => call.startsWith('pr merge'))).toBeGreaterThan(lastChecks);
    expect(calls.indexOf(UPDATE_CALL)).toBeLessThan(lastChecks);
  });

  it('does not merge when a check of the updated head fails', async () => {
    commitCleanChanges();
    pushBranch();
    stage.repo.advanceOriginMain(OTHER_TASK);

    stage.gh.onUpdateBranch(
      'printf "unit\\tfail\\t3m\\thttps://example.invalid/run/2\\n" > "$dir/required-checks"; echo 1 > "$dir/required-checks-exit"'
    );

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'merge' });

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.join('\n')).toContain(`a check of ${BRANCH} failed`);
    expect(mergeCalls()).toEqual([]);
  });

  it('does not merge when the checks of the updated head stay pending', async () => {
    commitCleanChanges();
    pushBranch();
    stage.repo.advanceOriginMain(OTHER_TASK);
    stage.gh.onUpdateBranch('echo 300 > "$dir/pending-checks"');

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'merge' });

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.join('\n')).toContain('were still pending after 60 minutes');
    expect(mergeCalls()).toEqual([]);
  }, 30_000);

  it('returns a conflict found by the update to build with its files', async () => {
    stage.commitOnBranch({
      files: { 'shared.txt': 'task change\n', 'notes.md': 'task note\n' },
      message: 'task change',
    });

    pushBranch();
    stage.repo.advanceOriginMain(OTHER_TASK);

    stage.repo.originGit('branch', 'next', 'main');

    stage.repo.advanceOriginBranch('next', {
      files: { 'shared.txt': 'main change\n', 'notes.md': 'main note\n' },
      message: 'conflicting task',
    });

    stage.gh.onUpdateBranch('git fetch -q origin next && git push -q origin FETCH_HEAD:refs/heads/main');

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'merge' });

    expect(result.exitCode).not.toBe(0);
    expect(updateCalls()).toEqual([UPDATE_CALL]);
    expect(parseRebaseConflict(result.tail)?.files).toEqual(['notes.md', 'shared.txt']);
    expect(mergeCalls()).toEqual([]);
  });

  it('fails with the gh output when the update fails without a conflict', async () => {
    commitCleanChanges();
    pushBranch();
    stage.repo.advanceOriginMain(OTHER_TASK);
    stage.gh.onUpdateBranch('echo "permission denied" >&2; exit 1');

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'merge' });

    expect(result.exitCode).not.toBe(0);
    expect(result.tail).toContain('permission denied');
    expect(result.tail).toContain('gh pr update-branch failed without conflicts; see the output above');
    expect(mergeCalls()).toEqual([]);
  });

  it('checks locally when no CI checks are reported', async () => {
    commitCleanChanges();
    pushBranch();
    stage.gh.update({ prNumber: 7, squashMerges: true, checks: 'none' });
    stage.repo.advanceOriginMain(OTHER_TASK);

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'merge' });

    expect(result.exitCode).toBe(0);
    expect(checkRuns()).toBe(1);
    expect(updateCalls()).toEqual([]);
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('still runs the scope check before the update', async () => {
    const folder = SCOPE_FOLDERS.inner;
    const files = { [`${folder}/x.txt`]: 'x\n', ...ScopeFixture.files(folder, { checks: ['exit 4'] }) };
    stage.commitOnBranch({ files, message: 'task change' });
    pushBranch();
    stage.repo.advanceOriginMain(OTHER_TASK);

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'merge' });

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.at(-1)).toBe(`scope ${folder}: check failed (exit 4): exit 4`);
    expect(updateCalls()).toEqual([]);
    expect(mergeCalls()).toEqual([]);
  });

  it('updates again when the base moves after the update', async () => {
    commitCleanChanges();
    pushBranch();
    stage.repo.advanceOriginMain(OTHER_TASK);
    const moved = path.join(stage.gh.binDir, 'moved');
    stage.gh.onSleep(`[ -e "${moved}" ] || { touch "${moved}" && git fetch -q origin main && ${PUSH_EMPTY_COMMIT}; }`);

    const result = await stage.runStage('merge', { check: CHECK_RUN, updateBranch: 'merge' });

    expect(result.exitCode).toBe(0);
    expect(updateCalls()).toEqual([UPDATE_CALL, UPDATE_CALL]);
    expect(mergeCalls()).toEqual([mergeCallOf(originBranchHead())]);
    expect(stage.repo.originGit('log', '--format=%s', 'main')).toContain('moved');
  });
});

describe('shipped merge stage and the checks of scopes', () => {
  const FOLDER = SCOPE_FOLDERS.inner;
  const CHANGE = { [`${FOLDER}/x.txt`]: 'x\n' };

  function failureLine(command: string, exitCode = 1): string {
    return `scope ${FOLDER}: check failed (exit ${exitCode}): ${command}`;
  }

  it("fails the merge when a touched scope's check fails on the merged code", async () => {
    stage.gh.update({ prNumber: 7 });
    const command = `[ ! -e other.txt ] || [ ! -e ${FOLDER}/x.txt ]`;
    stage.commitOnBranch({ files: CHANGE, message: 'task change' });

    stage.repo.advanceOriginMain({
      files: { ...ScopeFixture.files(FOLDER, { checks: [command] }), 'other.txt': 'other\n' },
      message: 'other task',
    });

    const result = await stage.runStage('merge', { check: CHECK_RUN });

    expect(result.exitCode).not.toBe(0);
    expect(checkRuns()).toBe(2);
    expect(result.tail.filter(line => line === failureLine(command))).toHaveLength(1);
    expect(result.tail.join('\n')).toContain('merge check failed:');
    expect(mergeCalls()).toEqual([]);
  });

  it('blocks when the scope check fails on the base alone', async () => {
    stage.gh.update({ prNumber: 7 });
    stage.commitOnBranch({ files: CHANGE, message: 'task change' });

    stage.repo.advanceOriginMain({ files: ScopeFixture.files(FOLDER, { checks: ['false'] }), message: 'other task' });

    const result = await stage.runStage('merge', { check: CHECK_RUN });

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.filter(line => line === failureLine('false'))).toHaveLength(2);
    expect(parseBlockedReason(result.tail)).toContain('on its own; repair it');
    expect(mergeCalls()).toEqual([]);
  });

  it('still runs a failing root check', async () => {
    stage.gh.update({ prNumber: 7 });
    stage.commitOnBranch({ files: CHANGE, message: 'task change' });
    stage.repo.advanceOriginMain({ files: ScopeFixture.files(FOLDER, { checks: ['true'] }), message: 'other task' });

    const result = await stage.runStage('merge', { check: `${CHECK_RUN} && [ ! -e shared.txt ]` });

    expect(result.exitCode).not.toBe(0);
    expect(checkRuns()).toBe(2);
    expect(mergeCalls()).toEqual([]);
  });

  it('runs the scope check when CI passed on a branch that holds the tip', async () => {
    stage.gh.update({ prNumber: 7 });
    const files = { ...CHANGE, ...ScopeFixture.files(FOLDER, { checks: ['exit 4'] }) };
    stage.commitOnBranch({ files, message: 'task change' });

    const result = await stage.runStage('merge', { check: CHECK_RUN });

    expect(result.exitCode).toBe(1);
    expect(checkRuns()).toBe(0);
    expect(result.tail.at(-1)).toBe(failureLine('exit 4', 4));
    expect(mergeCalls()).toEqual([]);
  });

  it('merges once the scope check passed on a branch that holds the tip', async () => {
    stage.gh.update({ prNumber: 7 });
    const files = { ...CHANGE, ...ScopeFixture.files(FOLDER, { checks: [CHECK_RUN] }) };
    stage.commitOnBranch({ files, message: 'task change' });

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(checkRuns()).toBe(1);
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('runs the scope check once when FAC_VAR_CHECK already runs it', async () => {
    stage.gh.update({ prNumber: 7, checks: 'none' });
    const files = { ...CHANGE, ...ScopeFixture.files(FOLDER, { checks: [CHECK_RUN] }) };
    stage.commitOnBranch({ files, message: 'task change' });
    stage.repo.advanceOriginMain({ files: { 'other.txt': 'other\n' }, message: 'other task' });

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(checkRuns()).toBe(1);
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('checks the scopes of the combination when vars.mergeCheck and vars.check are empty', async () => {
    stage.gh.update({ prNumber: 7, checks: 'none' });
    stage.commitOnBranch({ files: CHANGE, message: 'task change' });
    stage.repo.advanceOriginMain({ files: ScopeFixture.files(FOLDER, { checks: ['exit 4'] }), message: 'other task' });

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(result.tail).toContain(`checking the scopes of ${BRANCH} merged with origin/main`);
    expect(result.tail).toContain(failureLine('exit 4', 4));
    expect(mergeCalls()).toEqual([]);
  });
});

describe('shipped merge stage when the pull request was merged by hand', () => {
  it('finishes without merging again when the pull request was merged by hand', async () => {
    commitConflictingChanges();
    stage.repo.git('push', '-q', 'origin', BRANCH);
    stage.gh.update({ prNumber: 7, prState: 'MERGED', prHeadOid: stage.head() });
    stage.writeTaskFile('followups.md', FOLLOWUPS);

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls().some(call => call.startsWith('pr merge'))).toBe(false);
    expect(result.tail.join('\n')).toContain('is already merged');
    expect(stage.createdTasks().map(({ task }) => task.title)).toEqual(['Follow-ups from T-001: Add login']);
  });

  it('fails when the branch has commits that the pull request merged by hand does not hold', async () => {
    commitCleanChanges();
    stage.repo.git('push', '-q', 'origin', BRANCH);
    const mergedHead = stage.head();
    stage.commitOnBranch({ files: { 'notes.md': 'fix after the merge\n' }, message: 'fix after the merge' });
    stage.gh.update({ prNumber: 7, prState: 'MERGED', prHeadOid: mergedHead });

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(stage.gh.calls().some(call => call.startsWith('pr merge'))).toBe(false);

    expect(result.tail.join('\n')).toContain(
      `without the later commits of ${BRANCH}; the pr stage opens a new pull request for them`
    );
  });

  it('finishes when the merged head is a commit that only origin has', async () => {
    commitCleanChanges();
    stage.repo.git('push', '-q', 'origin', BRANCH);

    const mergedHead = stage.repo.advanceOriginBranch(BRANCH, {
      files: { 'notes.md': 'edited on GitHub\n' },
      message: 'edit on GitHub',
    });

    stage.gh.update({ prNumber: 7, prState: 'MERGED', prHeadOid: mergedHead });

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls().some(call => call.startsWith('pr merge'))).toBe(false);
    expect(result.tail.join('\n')).toContain('is already merged');
  });

  it("fails with git's error when the merged head cannot be fetched", async () => {
    commitCleanChanges();
    const missingHead = '1234567890'.repeat(4);
    stage.gh.update({ prNumber: 7, prState: 'MERGED', prHeadOid: missingHead });

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.join('\n')).toContain(`not our ref ${missingHead}`);
    expect(result.tail.join('\n')).not.toContain('without the later commits of');
  });
});

describe('shipped merge stage and the base of the pull request', () => {
  it('retargets a pull request based on another branch before the merge', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, prBase: 'factory/T-000-below' });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);

    expect(stage.gh.calls().filter(call => /^pr (?:edit|merge)/.test(call))).toEqual([
      `pr edit ${BRANCH} --base main`,
      mergeCall(),
    ]);
  });

  it('leaves a pull request on the base branch alone', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });

    await stage.runStage('merge');

    expect(stage.gh.calls().some(call => call.startsWith('pr edit'))).toBe(false);
  });

  it('waits for GitHub to change the base of a pull request in a stack', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, prBase: 'factory/T-000-below', failPrEdit: true });
    stage.gh.baseBranches(['factory/T-000-below', 'main']);
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls().filter(call => call.startsWith('pr edit'))).toHaveLength(2);
    expect(stage.gh.calls()).toContain(mergeCall());
  });

  it('does not merge when the base cannot be changed', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, prBase: 'factory/T-000-below', failPrEdit: true });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(stage.gh.calls().some(call => call.startsWith('pr merge'))).toBe(false);
    expect(result.tail.join('\n')).toContain('still targets factory/T-000-below after 2 minutes');
  });
});

describe('shipped merge stage when checks run on a moved branch', () => {
  it('merges only after the pending checks have passed', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.skipSleeps();
    stage.gh.pendingChecks(2);

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);

    expect(stage.gh.calls().filter(call => /^pr (?:checks|merge)/.test(call))).toEqual([
      REQUIRED_CHECKS_CALL,
      REQUIRED_CHECKS_CALL,
      REQUIRED_CHECKS_CALL,
      ALL_CHECKS_CALL,
      mergeCall(),
    ]);
  });

  it('does not merge when a pending check fails', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'fail' });
    stage.gh.skipSleeps();
    stage.gh.pendingChecks(1);

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.join('\n')).toContain(`a check of ${BRANCH} failed`);
    expect(stage.gh.calls().some(call => call.startsWith('pr merge'))).toBe(false);
  });

  it('does not merge a retargeted pull request with a failed check', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'fail', prBase: 'factory/T-000-below' });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(stage.gh.calls().some(call => call.startsWith('pr merge'))).toBe(false);
  });

  it('merges past a failed check that the ci stage already passed', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'fail' });

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls()).toContain(mergeCall());
  });
});

describe('shipped merge stage when the moved head may have no checks', () => {
  it('does not merge a moved head for which no checks appear', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'none' });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge', { branchMoved: true });

    expect(result.exitCode).not.toBe(0);
    expect(parseBlockedReason(result.tail)).toContain('no checks appeared for the moved head');
    expect(allChecksCalls()).toBe(20);
    expect(mergeCalls()).toEqual([]);
  });

  it('does not merge a retargeted pull request without checks', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'none', prBase: 'factory/T-000-below' });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(parseBlockedReason(result.tail)).toContain('no checks appeared for the moved head');
    expect(stage.gh.calls()).toContain(`pr edit ${BRANCH} --base main`);
    expect(mergeCalls()).toEqual([]);
  });

  it('merges once the checks of a moved head appear and pass', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.skipSleeps();
    stage.gh.noChecks(3);

    const result = await stage.runStage('merge', { branchMoved: true });

    expect(result.exitCode).toBe(0);
    expect(allChecksCalls()).toBe(4);
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('waits before it asks for the checks of a head moved to the base branch', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.onSleep('echo sleep >> "$(dirname "$0")/calls.log"');

    const result = await stage.runStage('merge', { branchMoved: true });

    expect(result.exitCode).toBe(0);

    expect(stage.gh.calls().filter(call => /^(?:sleep|pr (?:checks|edit|merge))/.test(call))).toEqual([
      'sleep',
      REQUIRED_CHECKS_CALL,
      ALL_CHECKS_CALL,
      mergeCall(),
    ]);
  });

  it('reports a conflict of a moved head without waiting for checks', async () => {
    commitConflictingChanges();
    stage.gh.update({ prNumber: 7, checks: 'none' });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge', { branchMoved: true });

    expect(result.exitCode).not.toBe(0);
    expect(parseRebaseConflict(result.tail)).toEqual(CONFLICT);
    expect(allChecksCalls()).toBe(1);
    expect(mergeCalls()).toEqual([]);
  });
});

describe('shipped merge stage and required checks', () => {
  it('merges past a failed optional check when the required checks passed', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'fail' });
    stage.gh.requiredChecks({ output: 'lint\tpass\t3m\thttps://example.invalid/run/1', exitCode: 0 });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge', { branchMoved: true });

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls()).toContain(REQUIRED_CHECKS_CALL);
    expect(allChecksCalls()).toBe(0);
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it.each([{ branchMoved: true }, { branchMoved: false }])(
    'does not merge when a required check failed with branchMoved $branchMoved',
    async values => {
      commitCleanChanges();
      stage.gh.update({ prNumber: 7 });
      stage.gh.requiredChecks({ output: 'lint\tfail\t3m\thttps://example.invalid/run/1', exitCode: 1 });
      stage.gh.skipSleeps();

      const result = await stage.runStage('merge', values);

      expect(result.exitCode).not.toBe(0);
      expect(result.tail.join('\n')).toContain('lint\tfail');
      expect(result.tail.join('\n')).toContain(`a check of ${BRANCH} failed`);
      expect(mergeCalls()).toEqual([]);
    }
  );

  it('does not take an API error for no required checks', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'fail' });
    stage.gh.requiredChecks({ output: 'HTTP 502: Bad Gateway', exitCode: 1 });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge', { branchMoved: true });

    expect(result.exitCode).not.toBe(0);
    expect(allChecksCalls()).toBe(0);
    expect(mergeCalls()).toEqual([]);
  });

  it('does not take an API error for the end of pending checks when none are required', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'fail' });
    stage.gh.allChecksAnswers(['pending', 'error']);
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.join('\n')).toContain(`a check of ${BRANCH} failed`);
    expect(allChecksCalls()).toBe(3);
    expect(mergeCalls()).toEqual([]);
  });

  it('stops after eight API errors in a row when no checks are required', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.allChecksAnswers(Array.from({ length: 8 }, () => 'error' as const));
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.join('\n')).toContain(`gh pr checks failed for ${BRANCH} eight times in a row`);
    expect(allChecksCalls()).toBe(8);
    expect(mergeCalls()).toEqual([]);
  });
});

describe('shipped merge stage when the base branch moves', () => {
  it('merges on a later try when the base branch moved during the merge', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.raceMerges(1);

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls().filter(call => call.startsWith('pr merge'))).toHaveLength(2);
    expect(result.tail.join('\n')).toContain('Base branch was modified');
  });

  it('blocks after three tries when the base branch keeps moving', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.raceMerges(5);

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(parseBlockedReason(result.tail)).toMatch(/^origin\/main kept moving during the merge of factory\//);
    expect(stage.gh.calls().filter(call => call.startsWith('pr merge'))).toHaveLength(3);
  });

  it('fails at once on any other gh pr merge error', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.failMerges();

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(stage.gh.calls().filter(call => call.startsWith('pr merge'))).toHaveLength(1);
  });
});

describe('shipped merge stage with autoMerge', () => {
  const AUTO = { autoMerge: 'true' };

  it.each(['merged', 'failed'] as const)('waits for a stacked merge to finish as %s', async stackMergeResult => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, stackMergeResult });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge', AUTO);

    expect(stage.gh.calls()).toContainEqual(
      expect.stringContaining(`/pulls/7/merge-async -f sha=${stage.head()} -f merge_method=squash`)
    );

    expect(stage.gh.calls()).toContainEqual(expect.stringContaining('/merge-async/request-id'));
    expect(result.exitCode === 0).toBe(stackMergeResult === 'merged');
  });

  it('blocks when GitHub queues a stacked merge without confirming it', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, stackMergeResult: 'enqueued' });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge', AUTO);

    expect(parseBlockedReason(result.tail)).toContain('enqueued');
  });

  it('stops before submitting a stacked merge when a required check fails', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, stackMergeResult: 'merged' });
    stage.gh.requiredChecks({ output: 'lint\tfail\t3m\t', exitCode: 1 });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge', AUTO);

    expect(result.exitCode).toBe(1);
    expect(stage.gh.calls()).not.toContainEqual(expect.stringContaining('/merge-async'));
  });

  it('queues the merge with --auto and waits until GitHub has merged it', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.autoMergeStates(['OPEN UNKNOWN', 'OPEN MERGEABLE', 'MERGED UNKNOWN']);
    stage.gh.requiredChecks({ output: 'All required checks\tpending\t0\t', exitCode: 8 });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge', AUTO);

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls().filter(call => call.startsWith('pr merge'))).toEqual([expect.stringContaining('--auto')]);
    expect(stage.gh.calls().filter(call => call.includes('mergeable'))).toHaveLength(3);
  });

  it('checks the new base before it queues the merge again when the base moves while it waits', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.autoMergeStates(['OPEN MERGEABLE', 'OPEN MERGEABLE', 'MERGED UNKNOWN']);
    stage.gh.requiredChecks({ output: 'All required checks\tpending\t0\t', exitCode: 8 });
    stage.gh.onSleep(PUSH_EMPTY_COMMIT);

    const result = await stage.runStage('merge', { ...AUTO, check: CHECK_RUN });

    expect(result.exitCode).toBe(0);
    expect(checkRuns()).toBe(1);

    expect(mergeCalls()).toEqual([
      `${mergeCall()} --auto`,
      `pr merge ${BRANCH} --disable-auto`,
      `${mergeCall()} --auto`,
    ]);
  });

  it('fails with the failing check when a required check fails while it waits', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.autoMergeStates(['OPEN MERGEABLE']);
    stage.gh.requiredChecks({ output: 'All required checks\tfail\t3m\thttps://example.invalid/run/1', exitCode: 1 });
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge', AUTO);

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.join('\n')).toContain('a required check of');
    expect(result.tail.join('\n')).toContain('All required checks');
    expect(stage.gh.calls().at(-1)).toContain('--disable-auto');
  });

  it('fails when the pull request is closed while it waits', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.autoMergeStates(['CLOSED MERGEABLE']);
    stage.gh.skipSleeps();

    const result = await stage.runStage('merge', AUTO);

    expect(result.exitCode).not.toBe(0);
    expect(result.tail.join('\n')).toContain('was closed without merging');
  });

  it('merges directly when GitHub refuses to queue a pull request that can merge at once', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.gh.refuseAutoMerge();

    const result = await stage.runStage('merge', AUTO);

    expect(result.exitCode).toBe(0);

    expect(mergeCalls()).toEqual([`${mergeCall()} --auto`, mergeCall()]);
  });

  it('merges at once without autoMerge', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);

    expect(stage.gh.calls().filter(call => call.startsWith('pr merge'))).toEqual([
      expect.not.stringContaining('--auto'),
    ]);
  });
});

describe('shipped merge stage vars.mergeCheck', () => {
  it('runs vars.mergeCheck before vars.check on the merged code and merges when both pass', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });

    const result = await stage.runStage('merge', {
      mergeCheck: 'grep -q "main change" shared.txt && test -f feature.txt && touch merge-checked',
      check: 'test -f merge-checked',
    });

    expect(result.exitCode).toBe(0);
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('runs the checks with the git config of the repo when signing fails', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });
    new BrokenGitSetup(stage.repo).failSigning();

    const result = await stage.runStage('merge', {
      allowUnsignedCommits: 'true',
      mergeCheck: 'test "$(git config commit.gpgsign)" = true',
    });

    expect(result.exitCode).toBe(0);
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('checks again on the new base when the base moved during the check', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'none' });
    const pending = stage.repo.cloneOrigin();
    stage.repo.commitIn(pending, { files: { 'other.txt': 'merged meanwhile\n' }, message: 'merged meanwhile' });
    const runs = path.join(pending, 'check-runs');
    const check = `echo run >> ${runs}; [ "$(wc -l < ${runs})" -gt 1 ] || git -C ${pending} push -q origin main`;

    const result = await stage.runStage('merge', { mergeCheck: check });

    expect(result.exitCode).toBe(0);
    expect(fs.readFileSync(runs, 'utf8')).toBe('run\nrun\n');
    expect(mergeCalls()).toEqual([mergeCall()]);
  });

  it('fails without merging when vars.mergeCheck fails on the merged code', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7, checks: 'none' });
    const before = stage.head();

    const result = await stage.runStage('merge', {
      mergeCheck: 'if [ -e feature.txt ]; then echo "type error in feature.txt" >&2; exit 2; fi',
    });

    expect(result.exitCode).not.toBe(0);
    expect(stage.gh.calls().some(call => call.startsWith('pr merge'))).toBe(false);
    expect(result.tail.join('\n')).toContain('type error in feature.txt');
    expect(result.tail.join('\n')).toContain('merge check failed:');
    expect(stage.head()).toBe(before);
  });
});

describe('shipped merge stage parts', () => {
  const PART_2 = '# Add logout\n\nUsers cannot sign out of "all" sessions for $5.\n';
  const PART_3 = '# Add session list\n\nUsers cannot see their sessions.\n';

  it('queues the parts in order at the top of the queue after the merge', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.writeTaskFile('part-2.md', PART_2);
    stage.writeTaskFile('part-3.md', PART_3);
    stage.writeTaskFile('followups.md', FOLLOWUPS);

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    const created = stage.createdTasks();
    const second = created.find(({ task }) => task.title === 'Add logout');
    const third = created.find(({ task }) => task.title === 'Add session list');
    const followUps = created.find(({ task }) => task.title.startsWith('Follow-ups'));
    expect(created).toHaveLength(3);
    expect(second?.task).toMatchObject({ parent: 'T-001', dependsOn: ['T-001'], status: 'ready' });
    expect(second?.task.hold).toBeUndefined();
    expect(second?.brief).toContain(PART_2);
    expect(third?.task).toMatchObject({ parent: 'T-001', dependsOn: [second?.task.id] });
    expect(third?.brief).toContain(PART_3);

    const ranks = [second, third, followUps].map(entry => entry?.task.queueRank ?? '');
    expect([...ranks].sort()).toEqual(ranks);
  });

  it('queues each part once when the stage runs again', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.writeTaskFile('part-2.md', PART_2);
    await stage.runStage('merge');
    stage.writeTaskFile('part-3.md', PART_3);

    const rerun = await stage.runStage('merge');

    expect(rerun.exitCode).toBe(0);
    const created = stage.createdTasks().map(({ task }) => task);
    const second = created.find(task => task.title === 'Add logout');
    expect(created.map(task => task.title).sort()).toEqual(['Add logout', 'Add session list']);
    expect(created.find(task => task.title === 'Add session list')?.dependsOn).toEqual([second?.id]);
  });

  it('skips a part file that a revised plan emptied', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.writeTaskFile('part-2.md', PART_2);
    stage.writeTaskFile('part-3.md', ' \n');

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.createdTasks().map(({ task }) => task.title)).toEqual(['Add logout']);
  });

  it('passes and says so when a part cannot be queued after the merge', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.writeTaskFile('part-2.md', PART_2);
    stage.breakFactoryConfig();

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.createdTasks()).toEqual([]);
    expect(result.tail.join('\n')).toContain('not every part of this task was queued');
  });

  it('queues no part when gh pr merge fails', async () => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
    stage.writeTaskFile('part-2.md', PART_2);
    stage.gh.failMerges();

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(stage.createdTasks()).toEqual([]);
  });
});

describe('shipped merge stage follow-ups', () => {
  beforeEach(() => {
    commitCleanChanges();
    stage.gh.update({ prNumber: 7 });
  });

  it('creates one held task that carries followups.md after the merge', async () => {
    stage.writeTaskFile('followups.md', FOLLOWUPS);

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(mergeCalls()).toEqual([mergeCall()]);
    const created = stage.createdTasks();
    expect(created).toHaveLength(1);

    expect(created[0]?.task).toMatchObject({
      title: 'Follow-ups from T-001: Add login',
      hold: { source: 'cli' },
      status: 'ready',
    });

    expect(created[0]?.task.size).toBeUndefined();
    expect(created[0]?.brief).toContain(FOLLOWUPS);
  });

  it.each([
    { name: 'the structure review', code: undefined },
    { name: 'the structure review, with a blank followups.md', code: ' \n' },
  ])('creates one held task for the findings of $name', async ({ code }) => {
    stage.writeTaskFile('structure-followups.md', STRUCTURE_FOLLOWUPS);
    if (code !== undefined) {
      stage.writeTaskFile('followups.md', code);
    }

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    const created = stage.createdTasks();
    expect(created).toHaveLength(1);
    expect(created[0]?.task).toMatchObject({ title: 'Follow-ups from T-001: Add login', hold: { source: 'cli' } });
    expect(created[0]?.brief).toContain(STRUCTURE_FOLLOWUPS);
  });

  it('joins the findings of both reviews in one held task', async () => {
    stage.writeTaskFile('structure-followups.md', STRUCTURE_FOLLOWUPS);
    stage.writeTaskFile('followups.md', FOLLOWUPS);
    stage.writeTaskFile('merged-followups.md', 'left by an earlier run\n');

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    const created = stage.createdTasks();
    expect(created).toHaveLength(1);
    expect(created[0]?.brief).toContain(`${STRUCTURE_FOLLOWUPS}\n${FOLLOWUPS}`);
    expect(created[0]?.brief).not.toContain('left by an earlier run');
  });

  it('carries the findings of a scope reviewer', async () => {
    const scoped = '- medium: a/b rounds cents\n';
    stage.writeTaskFile('followups.md', FOLLOWUPS);
    stage.writeTaskFile(scopedFileName('followups.md', 'a/b'), scoped);

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    const created = stage.createdTasks();
    expect(created).toHaveLength(1);
    expect(created[0]?.brief).toContain(`${FOLLOWUPS}\n${scoped}`);
  });

  it.each([
    { name: 'missing', content: undefined },
    { name: 'empty', content: '' },
    { name: 'only whitespace', content: ' \n\t\n' },
  ])('creates no task when both follow-ups files are $name', async ({ content }) => {
    if (content !== undefined) {
      stage.writeTaskFile('structure-followups.md', content);
      stage.writeTaskFile('followups.md', content);
    }

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.createdTasks()).toEqual([]);
    expect(result.tail.join('\n')).not.toContain('follow-up task');
  });

  it('passes and says so when fac new fails after the merge', async () => {
    stage.writeTaskFile('followups.md', FOLLOWUPS);
    stage.breakFactoryConfig();

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(mergeCalls()).toEqual([mergeCall()]);
    expect(stage.createdTasks()).toEqual([]);
    expect(result.tail.join('\n')).toContain('follow-up task was not created');
  });

  it('fails without a follow-up task when gh pr merge fails', async () => {
    stage.writeTaskFile('followups.md', FOLLOWUPS);
    stage.gh.failMerges();

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(stage.createdTasks()).toEqual([]);
  });

  it('fails without a follow-up task when the rebase check fails', async () => {
    stage.writeTaskFile('followups.md', FOLLOWUPS);
    commitConflictingChanges();
    stage.gh.update({ prNumber: 7 });

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(stage.createdTasks()).toEqual([]);
  });
});
