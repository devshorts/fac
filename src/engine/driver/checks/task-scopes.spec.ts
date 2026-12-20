import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';
import type { CommitInput } from '../../../testing/temp-repo.js';

import { FactoryConfigError } from '../../../config/loader.js';
import { processEnvironment } from '../../../env/process.environment.js';
import { CliGitService } from '../../../git/cli-git-service.js';
import { FileTaskStore } from '../../../tasks/file-task-store.js';
import { CountingIdEnv } from '../../../testing/counting-id-env.js';
import { EngineFixtures } from '../../../testing/engine-fixtures.js';
import { SCOPE_FOLDERS, SCOPE_HOOKS, ScopeFixture } from '../../../testing/scope-fixture.js';
import { TempRepo } from '../../../testing/temp-repo.js';
import { pathsNamedIn, TaskScopes, touchedFolders } from './task-scopes.js';

const { outer, inner, sibling, unrelated } = SCOPE_FOLDERS;

const { stages: HOOK_STAGES } = EngineFixtures.workflow({
  stages: [{ name: SCOPE_HOOKS.early, description: 'Scope steps', hook: true }],
});

const SCOPE_FILE_OF_UNRELATED = `${unrelated}/.factory/scope.yaml`;

const EVERY_SCOPE: Record<string, string> = {
  ...ScopeFixture.files(outer),
  ...ScopeFixture.files(inner),
  ...ScopeFixture.files(sibling),
  ...ScopeFixture.files(unrelated),
};

/** A repo with scope files on main, and a task on a branch of its own whose worktree is the repo root. */
class ScopedTask {
  readonly repo: TempRepo;
  task: TaskState;
  private readonly store: FileTaskStore;

  constructor(files: Record<string, string>) {
    this.repo = TempRepo.createUninitialized({ 'README.md': 'hello\n', '.gitignore': '.factory/tasks/\n', ...files });
    this.store = new FileTaskStore(this.repo.paths, new CountingIdEnv());
    this.task = EngineFixtures.task({ worktree: '.', baseRef: this.head() });
    fs.mkdirSync(this.repo.paths.taskDir(this.task.id), { recursive: true });
    this.store.init(this.task);
    this.repo.git('checkout', '-q', '-b', this.task.branch);
  }

  /** Commits a change to each of the paths. */
  commit(...names: string[]): void {
    this.commitFiles({ files: Object.fromEntries(names.map(name => [name, 'change\n'])), message: 'work' });
  }

  commitFiles(input: CommitInput): void {
    this.repo.commitIn(this.repo.root, input);
  }

  deleteFile(name: string): void {
    fs.rmSync(path.join(this.repo.root, name));
  }

  async folders(workflow: { plannedFilesIn?: string } = { plannedFilesIn: 'plan.md' }): Promise<string[]> {
    return (await this.touched(workflow)).scopes.map(scope => scope.folder);
  }

  head(): string {
    return this.repo.git('rev-parse', 'HEAD');
  }

  plan(text: string): void {
    this.store.writeTaskFile(this.task.id, 'plan.md', text);
  }

  touched(workflow: { plannedFilesIn?: string } = { plannedFilesIn: 'plan.md' }) {
    return new TaskScopes({
      paths: this.repo.paths,
      workflow: { baseBranch: 'main', stages: HOOK_STAGES, ...workflow },
      personas: new Map(),
      git: new CliGitService(processEnvironment()),
      store: this.store,
    }).touchedBy(this.task);
  }
}

function scopedTask(files: Record<string, string> = EVERY_SCOPE): ScopedTask {
  const scoped = new ScopedTask(files);

  onTestFinished(() => {
    scoped.repo.remove();
  });

  return scoped;
}

describe('TaskScopes', () => {
  it('applies nested scopes, parents first, and no untouched one', async () => {
    const scoped = scopedTask();
    scoped.commit(`${inner}/x.ts`);

    expect(await scoped.folders()).toEqual([outer, inner]);
  });

  it('counts untracked files', async () => {
    const scoped = scopedTask();
    scoped.repo.writeFile(`${unrelated}/new.ts`, 'new\n');

    expect(await scoped.folders()).toEqual([unrelated]);
  });

  it('does not take a folder with the same prefix', async () => {
    const scoped = scopedTask();
    scoped.commit(`${unrelated}-old/x.ts`);

    expect(await scoped.folders()).toEqual([]);
  });

  it('never takes the root factory folder as a scope', async () => {
    const scoped = scopedTask({ '.factory/scope.yaml': '{}\n' });
    scoped.commit('x.ts');

    expect(await scoped.folders()).toEqual([]);
  });

  it('leaves out a scope whose file the task deleted', async () => {
    const scoped = scopedTask();
    scoped.deleteFile(SCOPE_FILE_OF_UNRELATED);

    expect(await scoped.folders()).toEqual([]);
  });

  it('ignores commits the branch got by a rebase onto origin', async () => {
    const scoped = scopedTask();
    scoped.repo.addBareOrigin();
    scoped.commit(`${unrelated}/x.ts`);
    scoped.repo.advanceOriginMain({ files: { [`${inner}/theirs.ts`]: 'theirs\n' }, message: 'other task' });
    scoped.repo.git('fetch', '-q', 'origin');
    scoped.repo.git('rebase', '-q', 'origin/main');

    expect(await scoped.folders()).toEqual([unrelated]);
  });

  it('uses the same bases for a stacked task', async () => {
    const scoped = scopedTask();
    const branch = 'factory/T-000-below';
    scoped.repo.git('checkout', '-q', '-b', branch);
    scoped.commit(`${inner}/below.ts`);
    scoped.task = { ...scoped.task, baseRef: scoped.head(), stack: { taskId: 'T-000', branch, landed: false } };
    scoped.repo.git('checkout', '-q', '-b', 'factory/T-001-above');
    scoped.commit(`${unrelated}/x.ts`);

    expect(await scoped.folders()).toEqual([unrelated]);
  });

  it('works without a local base branch', async () => {
    const scoped = scopedTask();
    scoped.commit(`${unrelated}/x.ts`);
    scoped.repo.git('branch', '-q', '-D', 'main');

    expect(await scoped.folders()).toEqual([unrelated]);
  });

  it('uses the plan until the branch changes, then the diff', async () => {
    const scoped = scopedTask();
    scoped.plan(`Change \`${inner}/x.ts\`.`);
    const planned = await scoped.folders();

    scoped.commit(`${unrelated}/x.ts`);
    const real = await scoped.folders();

    expect(planned).toEqual([outer, inner]);
    expect(real).toEqual([unrelated]);
  });

  it('takes no scope from a plan that the workflow does not name', async () => {
    const scoped = scopedTask();
    scoped.plan(`Change \`${inner}/x.ts\`.`);

    expect(await scoped.folders({})).toEqual([]);
  });

  it('says whether the checkout holds a scope file, touched or not', async () => {
    const scoped = scopedTask(ScopeFixture.files(unrelated));
    const bare = scopedTask({ '.factory/scope.yaml': '{}\n' });
    scoped.commit('x.ts');
    bare.commit('x.ts');

    const touched = await scoped.touched();
    const none = await bare.touched();

    expect(touched).toMatchObject({ scopes: [], hasScopeFiles: true });
    expect(none.hasScopeFiles).toBe(false);
  });

  it('takes no scope before the plan is written', async () => {
    expect(await scopedTask().folders()).toEqual([]);
  });

  it('reads only backticked or extension-bearing paths of the plan', async () => {
    const scoped = scopedTask();
    scoped.plan(`See ${inner}/README and https://example.com/${inner}/y.ts. Change \`${unrelated}/Makefile\`.`);

    expect(await scoped.folders()).toEqual([unrelated]);
  });

  it('skips an invalid scope file the task did not change, and throws when it did', async () => {
    const scoped = scopedTask({ ...ScopeFixture.files(inner), ...ScopeFixture.rawFile(unrelated, 'gate: human\n') });
    scoped.commit(`${unrelated}/x.ts`, `${inner}/x.ts`);

    const { scopes, skipped } = await scoped.touched();

    expect(scopes.map(scope => scope.folder)).toEqual([inner]);
    expect(skipped).toEqual([{ folder: unrelated, file: SCOPE_FILE_OF_UNRELATED, reason: 'Unrecognized key: "gate"' }]);

    scoped.commitFiles({ files: ScopeFixture.rawFile(unrelated, 'stages: []\n'), message: 'edit the scope' });

    await expect(scoped.touched()).rejects.toThrow(FactoryConfigError);
    await expect(scoped.touched()).rejects.toThrow(SCOPE_FILE_OF_UNRELATED);
  });

  it('skips an invalid scope file that only the plan names, so that a task can repair it', async () => {
    const scoped = scopedTask(ScopeFixture.rawFile(unrelated, 'context: [no.md]\n'));
    scoped.plan(`Repair \`${SCOPE_FILE_OF_UNRELATED}\`.`);

    expect((await scoped.touched()).skipped).toEqual([
      { folder: unrelated, file: SCOPE_FILE_OF_UNRELATED, reason: `context.0: no such file: ${unrelated}/no.md` },
    ]);
  });

  it('skips a scope whose step names an undeclared hook point until the task changes the file', async () => {
    const steps = [{ hook: SCOPE_HOOKS.late, run: 'true' }];
    const scoped = scopedTask(ScopeFixture.files(unrelated, { steps }));
    scoped.commit(`${unrelated}/x.ts`);
    const reason = `steps.0.hook: hook point "${SCOPE_HOOKS.late}" is not declared in the workflow; declared: ${SCOPE_HOOKS.early}`;

    expect(await scoped.touched()).toEqual({
      scopes: [],
      skipped: [{ folder: unrelated, file: SCOPE_FILE_OF_UNRELATED, reason }],
      hasScopeFiles: true,
    });

    scoped.commitFiles({
      files: ScopeFixture.files(unrelated, { steps, checks: ['true'] }),
      message: 'edit the scope',
    });

    await expect(scoped.touched()).rejects.toThrow(reason.slice('steps.0.hook: '.length));
  });

  it('throws when the task deletes a context file that a scope names', async () => {
    const scoped = scopedTask(ScopeFixture.files(unrelated, { docs: { 'ledger.md': 'ledger\n' } }));
    scoped.deleteFile(`${unrelated}/ledger.md`);

    await expect(scoped.touched()).rejects.toThrow(`context.0: no such file: ${unrelated}/ledger.md`);
  });
});

describe('touchedFolders', () => {
  it('puts a parent before its children, whatever the order given', () => {
    expect(touchedFolders(['a/b', 'a/-b', 'a'], ['a/b/x', 'a/-b/x'])).toEqual(['a', 'a/-b', 'a/b']);
  });

  it('takes a path that names the folder with a slash, and not one without', () => {
    expect(touchedFolders(['a', 'b'], ['a/', 'b'])).toEqual(['a']);
  });
});

describe('pathsNamedIn', () => {
  it.each([
    { text: 'Change `a/Makefile` and `cat a/b`.', paths: ['a/Makefile', 'cat', 'a/b'] },
    { text: 'Change a/x.ts, (./b/y.ts) and **c/z.ts**.', paths: ['a/x.ts', 'b/y.ts', 'c/z.ts'] },
    { text: 'See a/x.ts:12 and [z](c/z.ts).', paths: ['a/x.ts', 'c/z.ts'] },
    { text: 'See a/b/README, <https://example.com/a/x.ts> or `https://example.com/a`.', paths: [] },
    { text: '```yaml\nfile: a/x.yaml\n```\n', paths: ['a/x.yaml'] },
  ])('reads $paths', ({ text, paths }) => {
    expect(pathsNamedIn(text)).toEqual(paths);
  });
});
