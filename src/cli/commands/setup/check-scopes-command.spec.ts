import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { FactoryAppApi } from '../../../engine/engine-contracts.js';
import type { TaskState } from '../../../tasks/task-state.js';

import { FactoryConfigError } from '../../../config/loader.js';
import { FactoryApp } from '../../../engine/app/factory-app.js';
import { FactoryError } from '../../../engine/errors.js';
import { processEnvironment } from '../../../env/process.environment.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { SCOPE_FOLDERS, ScopeFixture } from '../../../testing/scope-fixture.js';
import { buildProgram } from '../../program.js';

const { outer, inner, unrelated } = SCOPE_FOLDERS;

/** Appends the check's name to runs.log in the task folder. */
function logged(name: string): string {
  return `echo ${name} >> "$FAC_TASK_DIR/runs.log"`;
}

describe('fac check-scopes', () => {
  /** A task that changed one file in each of the folders, in a repo with the scope files on main. */
  function changedTask(
    scopeFiles: Record<string, string>,
    ...changed: string[]
  ): { h: DriverHarness; task: TaskState } {
    const h = DriverHarness.create({
      workflow: { vars: { check: 'root check' }, stages: [{ name: 'build', description: 'Build', run: 'true' }] },
      personas: [],
    });

    onTestFinished(() => h.dispose());
    h.repo.commitIn(h.repo.root, { files: { 'a.txt': 'a\n', ...scopeFiles }, message: 'add scopes' });
    const task = h.newTask();
    const files = Object.fromEntries([...changed, '.'].map(folder => [`${folder}/x.ts`, 'x\n']));
    h.commitInWorktree(task, { files, message: 'work' });

    return { h, task };
  }

  async function checkScopes(app: FactoryAppApi, cwd: string, id = 'T-001'): Promise<RecordingCliContext> {
    const context = new RecordingCliContext(app, { cwd });
    await buildProgram(context).parseAsync(['check-scopes', id], { from: 'user' });

    return context;
  }

  it('runs every touched check and names each failing scope', async () => {
    const { h, task } = changedTask(
      {
        ...ScopeFixture.files(outer, { checks: [`${logged('outer')}; exit 3`] }),
        ...ScopeFixture.files(inner, { checks: [logged('inner one'), logged('inner two')] }),
        ...ScopeFixture.files(unrelated, { checks: [logged('unrelated')] }),
      },
      inner
    );

    const { out, err, exitCodes } = await checkScopes(h.app, h.worktreePath(task));

    expect(h.taskFile(task.id, 'runs.log')).toBe('outer\ninner one\ninner two\n');

    expect(out).toEqual([
      `scope ${outer}: ${logged('outer')}; exit 3`,
      `scope ${inner}: ${logged('inner one')}`,
      `scope ${inner}: ${logged('inner two')}`,
    ]);

    expect(err).toEqual([`scope ${outer}: check failed (exit 3): ${logged('outer')}; exit 3`]);
    expect(exitCodes).toEqual([1]);
  });

  it('runs each check at the root of the checkout with the variables of the task', async () => {
    const facts = 'printf "%s\\n" "$PWD" "$FAC_WORKTREE" "$FAC_VAR_CHECK" "$FAC_TASK_ID" > "$FAC_TASK_DIR/facts"';
    const { h, task } = changedTask(ScopeFixture.files(inner, { checks: [facts] }), inner);
    const worktree = h.worktreePath(task);

    const { exitCodes } = await checkScopes(h.app, path.join(worktree, inner));

    expect(h.taskFile(task.id, 'facts')).toBe(`${worktree}\n${worktree}\nroot check\nT-001\n`);
    expect(exitCodes).toEqual([]);
  });

  it('keeps a check of several lines on one line of output', async () => {
    const { h, task } = changedTask(ScopeFixture.files(inner, { checks: ['true\nexit 1'] }), inner);

    const { out, err } = await checkScopes(h.app, h.worktreePath(task));

    expect(out).toEqual([`scope ${inner}: true exit 1`]);
    expect(err).toEqual([`scope ${inner}: check failed (exit 1): true exit 1`]);
  });

  it('prints nothing when no touched scope has checks', async () => {
    const { h, task } = changedTask(ScopeFixture.files(unrelated, { checks: ['exit 1'] }));

    expect(await checkScopes(h.app, h.worktreePath(task))).toMatchObject({ out: [], err: [], exitCodes: [] });
  });

  it('warns about a skipped scope and exits 0', async () => {
    const { h, task } = changedTask(
      { ...ScopeFixture.rawFile(outer, 'context: [no.md]\n'), ...ScopeFixture.files(inner, { checks: ['true'] }) },
      inner
    );

    const { out, err, exitCodes } = await checkScopes(h.app, h.worktreePath(task));

    expect(out).toEqual([`scope ${inner}: true`]);

    expect(err).toEqual([
      `scope ${outer}: skipped, invalid ${outer}/.factory/scope.yaml: context.0: no such file: ${outer}/no.md`,
    ]);

    expect(exitCodes).toEqual([]);
  });

  it('fails when the task made the scope file invalid', async () => {
    const { h, task } = changedTask(ScopeFixture.files(inner));
    h.commitInWorktree(task, { files: ScopeFixture.rawFile(inner, 'gate: human\n'), message: 'break it' });

    const run = checkScopes(h.app, h.worktreePath(task));

    await expect(run).rejects.toThrow(FactoryConfigError);
    await expect(run).rejects.toThrow(`${inner}/.factory/scope.yaml: Unrecognized key: "gate"`);
  });

  it('works from a detached linked worktree outside .factory/worktrees', async () => {
    const { h, task } = changedTask(
      ScopeFixture.files(inner, { checks: ['echo "$FAC_WORKTREE" > "$FAC_TASK_DIR/where"'] }),
      inner
    );

    const trial = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-trial-'))), 'merge-check');

    onTestFinished(() => {
      fs.rmSync(path.dirname(trial), { recursive: true, force: true });
    });

    h.repo.git('worktree', 'add', '-q', '--detach', trial, task.branch);

    const app = FactoryApp.open(trial, { cliArgv: ['fac'], environment: processEnvironment() });
    const { exitCodes } = await checkScopes(app, trial);

    expect(exitCodes).toEqual([]);
    expect(h.taskFile(task.id, 'where')).toBe(`${trial}\n`);
  });

  it('says so when the worktree of the task is gone', async () => {
    const { h, task } = changedTask(ScopeFixture.files(inner, { checks: ['true'] }), inner);
    h.repo.git('worktree', 'remove', '--force', h.worktreePath(task));

    await expect(checkScopes(h.app, h.repo.root)).rejects.toThrow(`T-001 has no worktree at ${task.worktree}`);
  });

  it('fails for an unknown task', async () => {
    const { h } = changedTask({});

    await expect(checkScopes(h.app, h.repo.root, 'T-404')).rejects.toThrow(new FactoryError('No task T-404'));
  });
});
