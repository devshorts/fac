import { execFileSync } from 'node:child_process';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { BASE_COMMITS_PREFIX, CONFLICT_INSTRUCTION, parseRebaseConflict, REBASE_CONFLICT_PREFIX } from '../engine/rebase-conflict.js';
import { BuiltCli } from '../testing/built-cli.js';
import { StageScriptRepo } from '../testing/stage-script-repo.js';

const BRANCH = 'factory/T-001-a';
const CONFLICT_HEADER = `${REBASE_CONFLICT_PREFIX} ${BRANCH} does not rebase cleanly onto origin/main`;

const CLOSING = 'Task T-001: the full plan lives in the task folder, .factory/tasks/T-001/.';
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
  stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n', 'notes.md': 'main note\n' }, message: 'other task' });
}

function commitCleanChanges(): void {
  stage.commitOnBranch({ files: { 'feature.txt': 'feature\n' }, message: 'add feature' });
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

interface ConflictReport {
  beforeHeader: string | undefined;
  header: string | undefined;
  files: string[] | undefined;
  commits: string[];
}

function conflictReport(tail: string[]): ConflictReport {
  const headerIndex = tail.findIndex((line) => line.startsWith(REBASE_CONFLICT_PREFIX));
  const markerIndex = tail.findIndex((line) => line.startsWith(BASE_COMMITS_PREFIX));
  return {
    beforeHeader: tail[headerIndex - 1],
    header: tail[headerIndex],
    files: parseRebaseConflict(tail)?.files.sort(),
    commits: markerIndex === -1 ? [] : tail.slice(markerIndex + 1),
  };
}

describe('shipped pr stage', () => {
  it('fails with every conflicting file in the output tail and restores the branch', async () => {
    commitConflictingChanges();
    const before = stage.head();

    const result = await stage.runStage('pr');

    expect(result.exitCode).not.toBe(0);
    expect(conflictReport(result.tail)).toEqual({
      beforeHeader: CONFLICT_INSTRUCTION,
      header: expect.stringMatching(new RegExp(`^${CONFLICT_HEADER}`)),
      files: ['notes.md', 'shared.txt'],
      commits: [expect.stringMatching(/^[0-9a-f]{7,} other task$/)],
    });
    expect(stage.isRebaseInProgress()).toBe(false);
    expect(stage.repo.git('status')).not.toContain('rebase in progress');
    expect(stage.head()).toBe(before);
    expect(stage.gh.calls()).toEqual([]);
    expect(stage.repo.originGit('branch', '--list', BRANCH)).toBe('');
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
    expect(stage.gh.calls()).toContain(`pr view ${BRANCH} --json url --jq .url`);
    expect(stage.gh.calls().some((call) => call.startsWith(`pr create --head ${BRANCH} --base main`))).toBe(true);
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
    expect(stage.gh.calls().find((call) => call.startsWith('pr create'))).toMatch(/--body-file \S+$/);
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
    expect(stage.gh.calls().some((call) => call.startsWith('pr create'))).toBe(false);
  });
});

describe('shipped merge stage', () => {
  it('fails on conflict without calling gh pr merge and leaves HEAD and worktree unchanged', async () => {
    commitConflictingChanges();
    const before = stage.head();
    const worktreesBefore = stage.repo.git('worktree', 'list', '--porcelain');

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(conflictReport(result.tail)).toEqual({
      beforeHeader: CONFLICT_INSTRUCTION,
      header: expect.stringMatching(new RegExp(`^${CONFLICT_HEADER}`)),
      files: ['notes.md', 'shared.txt'],
      commits: [expect.stringMatching(/^[0-9a-f]{7,} other task$/)],
    });
    expect(stage.gh.calls().some((call) => call.startsWith('pr merge'))).toBe(false);
    expect(stage.head()).toBe(before);
    expect(stage.repo.git('status', '--porcelain')).toBe('');
    expect(stage.isRebaseInProgress()).toBe(false);
    expect(stage.repo.git('worktree', 'list', '--porcelain')).toBe(worktreesBefore);
  });

  it('merges a branch that rebases cleanly without rebasing it', async () => {
    commitCleanChanges();
    stage.repo.advanceOriginMain({ files: { 'shared.txt': 'main change\n' }, message: 'other task' });
    const before = stage.head();
    const worktreesBefore = stage.repo.git('worktree', 'list', '--porcelain');

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls()).toContain(`pr merge ${BRANCH} --squash`);
    expect(stage.head()).toBe(before);
    expect(stage.repo.git('worktree', 'list', '--porcelain')).toBe(worktreesBefore);
  });
});

describe('shipped merge stage follow-ups', () => {
  beforeEach(() => {
    commitCleanChanges();
  });

  it('creates one held task that carries followups.md after the merge', async () => {
    stage.writeTaskFile('followups.md', FOLLOWUPS);

    const result = await stage.runStage('merge');

    expect(result.exitCode).toBe(0);
    expect(stage.gh.calls()).toContain(`pr merge ${BRANCH} --squash`);
    const created = stage.createdTasks();
    expect(created).toHaveLength(1);
    expect(created[0]?.task).toMatchObject({ title: 'Follow-ups from T-001: Add login', hold: { source: 'cli' }, status: 'ready' });
    expect(created[0]?.task.size).toBeUndefined();
    expect(created[0]?.brief).toContain(FOLLOWUPS);
  });

  it.each([
    { name: 'missing', content: undefined },
    { name: 'empty', content: '' },
    { name: 'only whitespace', content: ' \n\t\n' },
  ])('creates no task when followups.md is $name', async ({ content }) => {
    if (content !== undefined) stage.writeTaskFile('followups.md', content);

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
    expect(stage.gh.calls()).toContain(`pr merge ${BRANCH} --squash`);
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

    const result = await stage.runStage('merge');

    expect(result.exitCode).not.toBe(0);
    expect(stage.createdTasks()).toEqual([]);
  });
});
