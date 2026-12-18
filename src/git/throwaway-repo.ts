import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';

import { GitError } from './git-error.js';

const execFileAsync = promisify(execFile);
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export interface ThrowawayRepoInput {
  /** Absolute; created. */
  readonly dir: string;
  /** Repository that has `commit`. */
  readonly source: string;
  readonly commit: string;
  readonly branch: string;
  readonly env: NodeJS.ProcessEnv;
}

/** A repository with one commit of another and none of its history, so nobody in it can read what came later. */
export class ThrowawayRepo {
  private constructor(
    readonly dir: string,
    private readonly env: NodeJS.ProcessEnv
  ) {}

  static async create({ dir, source, commit, branch, env }: ThrowawayRepoInput): Promise<ThrowawayRepo> {
    await fs.mkdir(dir, { recursive: true });
    const repo = new ThrowawayRepo(dir, env);
    await repo.git('init', '--quiet', '--initial-branch', 'main');
    await repo.git('config', 'user.name', 'fac');
    await repo.git('config', 'user.email', 'fac@example.invalid');
    await repo.git('config', 'commit.gpgsign', 'false');
    await repo.git('fetch', '--quiet', '--depth', '1', source, commit);
    await repo.git('reset', '--quiet', '--hard', 'FETCH_HEAD');
    await repo.git('checkout', '--quiet', '-b', branch);

    return repo;
  }

  async commitPatch(patchFile: string, message: string): Promise<void> {
    await this.git('apply', '--index', patchFile);
    await this.git('commit', '--quiet', '--no-verify', '--message', message);
  }

  async head(): Promise<string> {
    return (await this.git('rev-parse', 'HEAD')).trim();
  }

  private async git(...args: string[]): Promise<string> {
    try {
      const { stdout } = await execFileAsync('git', args, {
        cwd: this.dir,
        env: this.env,
        maxBuffer: MAX_OUTPUT_BYTES,
      });

      return stdout;
    } catch (error) {
      throw new GitError(args, error instanceof Error && 'stderr' in error ? String(error.stderr) : String(error));
    }
  }
}
