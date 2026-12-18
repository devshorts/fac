import { describe, expect, it } from 'vitest';

import { type BuilderChange, PathRulesFixture } from '../../../testing/path-rules-fixture.js';

const MIGRATION = { 'migrations/001.sql': 'create table a;\n' };
const SOURCE = { 'src/a.ts': 'export const a = 1;\n' };
const CI_WORKFLOW = { '.github/workflows/ci.yml': 'on: push\n' };
const RULES = ['migrations/**', '.github/**'];

const HELD = { status: 'awaiting_gate', stage: 'merge' };

describe('TaskDriver before a stage that enforces path rules', () => {
  it('holds a task whose diff changes a matching file and lists the file', async () => {
    const fixture = new PathRulesFixture({ needsHuman: RULES });
    fixture.build({ files: { ...MIGRATION, ...SOURCE } });

    const held = await fixture.drive();

    expect(held).toMatchObject({ ...HELD, pathHold: { files: ['migrations/001.sql'] } });
    expect(held.note).toContain('Changes files that need a human: migrations/001.sql.');
    expect(held.runs.map(run => run.stage)).toEqual(['build', 'ci']);
    expect(fixture.mergeCount()).toBe(0);
  });

  it('merges once the files are approved', async () => {
    const fixture = new PathRulesFixture({ needsHuman: RULES });
    fixture.build({ files: MIGRATION });
    await fixture.drive();

    fixture.approve();
    const done = await fixture.drive();

    expect(done).toMatchObject({
      status: 'done',
      approvedFiles: { 'migrations/001.sql': fixture.committedBlob('migrations/001.sql') },
    });

    expect(fixture.mergeCount()).toBe(1);
  });

  it.each<{ name: string; needsHuman?: string[] }>([
    { name: 'no file matches', needsHuman: RULES },
    { name: 'the workflow has no rules' },
  ])('merges without stopping when $name', async ({ needsHuman }) => {
    const fixture = new PathRulesFixture({ needsHuman });
    fixture.build({ files: needsHuman === undefined ? MIGRATION : SOURCE });

    const done = await fixture.drive();

    expect(done.status).toBe('done');
    expect(done.approvedFiles).toBeUndefined();
    expect(fixture.mergeCount()).toBe(1);
    expect(fixture.h.app.inboxEvents(fixture.taskId)).toEqual([]);
  });

  it('merges when only the plan names a matching file', async () => {
    const fixture = new PathRulesFixture({ needsHuman: RULES });
    fixture.build({ files: SOURCE, taskFiles: { 'plan.md': 'Change `migrations/001.sql`.\n' } });

    expect((await fixture.drive()).status).toBe('done');
  });

  it.each<{ name: string; change: BuilderChange }>([
    { name: 'renames a matching file out of the folder', change: { rename: { 'migrations/000.sql': 'old.sql' } } },
    { name: 'deletes a matching file', change: { remove: ['migrations/000.sql'] } },
    { name: 'leaves the change uncommitted', change: { files: { 'migrations/000.sql': 'x\n' }, uncommitted: true } },
  ])('holds a task that $name', async ({ change }) => {
    const fixture = new PathRulesFixture({ needsHuman: RULES, files: { 'migrations/000.sql': 'create table z;\n' } });
    fixture.build(change);

    expect(await fixture.drive()).toMatchObject({ ...HELD, pathHold: { files: ['migrations/000.sql'] } });
  });
});

describe('TaskDriver when the branch changes after the approval', () => {
  const FAILURES = ['the check failed\n', 'rebase conflict: does not rebase cleanly; conflicting files:\nsrc/a.ts\n'];

  it.each(FAILURES)('holds again for a new matching file only, after "%s"', async failure => {
    const fixture = new PathRulesFixture({ needsHuman: RULES });
    fixture.build({ files: MIGRATION });
    await fixture.drive();
    fixture.failNextMerge(failure);
    fixture.build({ files: CI_WORKFLOW });

    fixture.approve();
    const held = await fixture.drive();

    expect(held).toMatchObject({ ...HELD, pathHold: { files: ['.github/workflows/ci.yml'] } });
    expect(held.note).not.toContain('migrations/001.sql');
    expect(fixture.mergeCount()).toBe(0);

    fixture.approve();

    expect(await fixture.drive()).toMatchObject({
      status: 'done',
      approvedFiles: {
        '.github/workflows/ci.yml': fixture.committedBlob('.github/workflows/ci.yml'),
        'migrations/001.sql': fixture.committedBlob('migrations/001.sql'),
      },
    });
  });

  it.each<{ name: string; change: BuilderChange }>([
    { name: 'commits a change to', change: { files: { 'migrations/000.sql': 'create table b;\n' } } },
    {
      name: 'leaves an uncommitted change to',
      change: { files: { 'migrations/000.sql': 'create table b;\n' }, uncommitted: true },
    },
    { name: 'deletes', change: { remove: ['migrations/000.sql'], files: SOURCE } },
    { name: 'renames', change: { rename: { 'migrations/000.sql': 'old.sql' } } },
  ])('holds again when the next fix $name an approved file', async ({ change }) => {
    const fixture = new PathRulesFixture({ needsHuman: RULES, files: { 'migrations/000.sql': 'create table z;\n' } });
    fixture.build({ files: { 'migrations/000.sql': 'create table a;\n' } });
    await fixture.drive();
    fixture.failNextMerge('the check failed\n');
    fixture.build(change);

    fixture.approve();
    const held = await fixture.drive();

    expect(held).toMatchObject({ ...HELD, pathHold: { files: ['migrations/000.sql'] } });
    expect(fixture.mergeCount()).toBe(0);
  });

  it('merges after a second approval of the changed file', async () => {
    const fixture = new PathRulesFixture({ needsHuman: RULES });
    fixture.build({ files: MIGRATION });
    await fixture.drive();
    fixture.failNextMerge('the check failed\n');
    fixture.build({ files: { 'migrations/001.sql': 'create table b;\n' } });
    fixture.approve();
    const firstApproval = (await fixture.drive()).approvedFiles?.['migrations/001.sql'];

    fixture.approve();
    const done = await fixture.drive();

    const secondApproval = fixture.committedBlob('migrations/001.sql');

    expect(done).toMatchObject({ status: 'done', approvedFiles: { 'migrations/001.sql': secondApproval } });
    expect(secondApproval).not.toBe(firstApproval);
    expect(fixture.mergeCount()).toBe(1);
  });

  it('holds a task approved before contents were recorded', async () => {
    const fixture = new PathRulesFixture({ needsHuman: RULES });
    fixture.build({ files: MIGRATION });
    await fixture.drive();
    const { pathHold: _hold, note: _note, gateHeldByFac: _byFac, ...approved } = fixture.h.task(fixture.taskId);
    fixture.h.store.save({ ...approved, status: 'ready', approvedPaths: ['migrations/001.sql'] });

    const held = await fixture.drive();

    expect(held).toMatchObject({ ...HELD, pathHold: { files: ['migrations/001.sql'] } });

    fixture.approve();
    const done = await fixture.drive();

    expect(done.status).toBe('done');
    expect(done.approvedPaths).toBeUndefined();
  });

  it('merges when the next fix changes only files no rule matches', async () => {
    const fixture = new PathRulesFixture({ needsHuman: RULES });
    fixture.build({ files: MIGRATION });
    await fixture.drive();
    fixture.failNextMerge('the check failed\n');
    fixture.build({ files: { 'src/b.ts': 'export {};\n' } });

    fixture.approve();

    expect((await fixture.drive()).status).toBe('done');
    expect(fixture.mergeCount()).toBe(1);
  });

  it('gives a reply to the stage that onFail names', async () => {
    const fixture = new PathRulesFixture({ needsHuman: RULES });
    fixture.build({ files: MIGRATION });
    await fixture.drive();
    fixture.build({ remove: ['migrations/001.sql'], files: SOURCE });

    fixture.h.app.reply(fixture.taskId, 'Drop the migration.', 'cli');
    const done = await fixture.drive();

    expect(fixture.lastPrompt()).toContain('Drop the migration.');
    expect(done.status).toBe('done');
    expect(done.approvedFiles).toBeUndefined();
  });
});

describe('TaskDriver reading path rules', () => {
  it('ignores the rules that the task edits in its own worktree', async () => {
    const fixture = new PathRulesFixture({ needsHuman: ['migrations/**'] });
    fixture.build({ files: { ...fixture.workflowFile([]), ...MIGRATION } });

    expect(await fixture.drive()).toMatchObject({ ...HELD, pathHold: { files: ['migrations/001.sql'] } });
  });

  it('applies rules that only origin has', async () => {
    const fixture = new PathRulesFixture({});
    fixture.build({ files: MIGRATION });
    fixture.h.repo.advanceOriginMain({ files: fixture.workflowFile(RULES), message: 'protect migrations' });

    expect(await fixture.drive()).toMatchObject(HELD);
  });

  it('fails the task when the rules on the base branch are invalid', async () => {
    const fixture = new PathRulesFixture({});
    fixture.build({ files: SOURCE });
    const files = { '.factory/factory.yaml': 'pathRules: { needs-human: migrations }\n' };
    fixture.h.repo.advanceOriginMain({ files, message: 'break the rules' });

    const failed = await fixture.drive();

    expect(failed).toMatchObject({ status: 'failed', stage: 'merge' });
    expect(failed.note).toContain('.factory/factory.yaml pathRules.needs-human');
    expect(fixture.mergeCount()).toBe(0);
  });

  it('reads the tracking branch and logs it when the fetch fails', async () => {
    const fixture = new PathRulesFixture({});
    const { repo } = fixture.h;
    fixture.build({ files: MIGRATION });
    repo.advanceOriginMain({ files: fixture.workflowFile(RULES), message: 'protect migrations' });
    repo.git('fetch', '-q', 'origin');
    repo.git('remote', 'set-url', 'origin', `${repo.root}/gone`);

    expect(await fixture.drive()).toMatchObject(HELD);
    expect(fixture.driverLog()).toMatch(/fetch of origin\/main failed; path rules use .*: /);
  });

  it('reads the local base branch when there is no remote', async () => {
    const fixture = new PathRulesFixture({ needsHuman: RULES });
    fixture.h.repo.git('remote', 'remove', 'origin');
    fixture.build({ files: MIGRATION });

    expect(await fixture.drive()).toMatchObject(HELD);
  });

  it('uses the loaded rules when the base branch has no factory.yaml', async () => {
    const fixture = new PathRulesFixture({ needsHuman: RULES });
    const { repo } = fixture.h;
    fixture.build({ files: MIGRATION });
    repo.git('rm', '-rq', '--cached', '.factory');
    repo.git('commit', '-qm', 'stop tracking .factory');
    repo.git('push', '-q', 'origin', 'main');

    expect(await fixture.drive()).toMatchObject(HELD);
  });
});
