import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { describe, expect, it, onTestFinished } from 'vitest';

import { processEnvironment } from '../env/process.environment.js';
import { BuiltCli } from '../testing/built-cli.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { SCOPE_FOLDERS, ScopeFixture } from '../testing/scope-fixture.js';
import { TempRepo } from '../testing/temp-repo.js';

interface FacResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** The built CLI, run as a child process; removed when the test finishes. */
class FacCli {
  private readonly cli = BuiltCli.build();

  constructor() {
    onTestFinished(() => {
      this.cli.remove();
    });
  }

  /** Runs fac; with `closed`, the reader of its stdout goes away before fac prints. */
  async run(args: readonly string[], options: { cwd: string; closed: boolean }): Promise<FacResult> {
    const [command, ...prefix] = this.cli.argv;

    const child = spawn(command, [...prefix, ...args], {
      cwd: options.cwd,
      env: processEnvironment(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const exited = once(child, 'close') as Promise<[number | null]>;
    const stdout = options.closed ? Promise.resolve('') : text(child.stdout);
    const stderr = text(child.stderr);
    if (options.closed) {
      child.stdout.destroy();
    }

    const [status] = await exited;

    return { status, stdout: await stdout, stderr: await stderr };
  }
}

/** A repo with the held tasks T-001 and T-002. */
async function repoWithQueue(fac: FacCli): Promise<string> {
  const repo = TempRepo.create({
    workflow: { stages: [{ name: 'build', description: 'Build', run: 'true' }] },
    personas: [],
  });

  onTestFinished(() => {
    repo.remove();
  });

  for (const title of ['First', 'Second']) {
    expect(await fac.run(['new', title, '--no-start'], { cwd: repo.root, closed: false })).toMatchObject({ status: 0 });
  }

  return repo.root;
}

describe('fac with a stdout that closed early', () => {
  it.each([{ args: ['queue'] }, { args: ['status'] }, { args: ['--help'] }])(
    'exits 0 and prints no error for fac $args',
    async ({ args }) => {
      const fac = new FacCli();
      const cwd = await repoWithQueue(fac);

      const result = await fac.run(args, { cwd, closed: true });

      expect(result).toEqual({ status: 0, stdout: '', stderr: '' });
    }
  );

  it('keeps the move of fac queue move', async () => {
    const fac = new FacCli();
    const cwd = await repoWithQueue(fac);

    const moved = await fac.run(['queue', 'move', 'T-002', '--top'], { cwd, closed: true });
    const queue = await fac.run(['queue'], { cwd, closed: false });

    expect(moved).toEqual({ status: 0, stdout: '', stderr: '' });
    expect(queue.stdout).toMatch(/1\. T-002 .*\n2\. T-001 /);
  });

  it('finishes work that follows the first line and reports its failure', async () => {
    const fac = new FacCli();

    const h = DriverHarness.create({
      workflow: { stages: [{ name: 'build', description: 'Build', run: 'true' }] },
      personas: [],
    });

    onTestFinished(() => h.dispose());

    const { inner } = SCOPE_FOLDERS;
    const checks = ['sleep 0.2', 'echo ran > "$FAC_TASK_DIR/second"; exit 3'];
    h.repo.commitIn(h.repo.root, { files: ScopeFixture.files(inner, { checks }), message: 'add scope' });
    const task = h.newTask();
    h.commitInWorktree(task, { files: { [`${inner}/x.ts`]: 'x\n' }, message: 'work' });

    const result = await fac.run(['check-scopes', task.id], { cwd: h.worktreePath(task), closed: true });

    expect(h.taskFile(task.id, 'second')).toBe('ran\n');
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(`scope ${inner}: check failed (exit 3): ${checks[1]}\n`);
  });
});
