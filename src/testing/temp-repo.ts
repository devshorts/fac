import type { z } from 'zod';

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';

import type { FactoryConfig, PersonaSchema, WorkflowSchema } from '../config/schema.js';

import { initFactory } from '../config/init.js';
import { loadFactoryConfig } from '../config/loader.js';
import { FactoryPaths } from '../paths/factory-paths.js';

export type WorkflowInput = z.input<typeof WorkflowSchema>;
export type PersonaInput = z.input<typeof PersonaSchema>;

export interface TempRepoInput {
  workflow: WorkflowInput;
  personas: PersonaInput[];
}

export interface CommitInput {
  /** File content by path relative to the checkout. */
  files: Record<string, string>;
  message: string;
}

/** A throwaway git repo with one commit on main and a committed .factory folder. */
export class TempRepo {
  readonly paths: FactoryPaths;
  /** Absolute path of the bare origin; undefined until addBareOrigin() runs. */
  get originDir(): string | undefined {
    return this.origin;
  }

  private readonly clones: string[] = [];
  private origin: string | undefined;

  private constructor(readonly root: string) {
    this.paths = new FactoryPaths(root);
  }

  static create(input: TempRepoInput): TempRepo {
    return TempRepo.build(repo => {
      repo.writeFile('README.md', '# temp repo\n');
      repo.writeFactory(input);
    });
  }

  /** A throwaway git repo with `files` and the shipped .factory from `fac init`, committed on main. */
  static createInitialized(files: Record<string, string>): TempRepo {
    return TempRepo.build(repo => {
      for (const [relativePath, content] of Object.entries(files)) {
        repo.writeFile(relativePath, content);
      }
      initFactory(repo.paths, { force: false });
    });
  }

  /** A throwaway git repo with `files` committed on main and no .factory folder. */
  static createUninitialized(files: Record<string, string>): TempRepo {
    return TempRepo.build(repo => {
      for (const [relativePath, content] of Object.entries(files)) {
        repo.writeFile(relativePath, content);
      }
    });
  }

  private static build(populate: (repo: TempRepo) => void): TempRepo {
    const root = makeTempDir('fac-repo-');
    const repo = new TempRepo(root);
    repo.git('init', '-q', '-b', 'main');
    configureCommitter(root);
    populate(repo);
    repo.commitAll('initial commit');

    return repo;
  }

  /** Creates a bare repo in its own temp dir, adds it as `origin`, and pushes main. Throws if called twice. */
  addBareOrigin(): string {
    if (this.origin !== undefined) {
      throw new Error(`TempRepo already has a bare origin at ${this.origin}`);
    }
    const origin = makeTempDir('fac-origin-');
    runGit(origin, ['init', '--bare', '-q', '-b', 'main']);
    this.origin = origin;
    this.git('remote', 'add', 'origin', origin);
    this.git('push', '-q', 'origin', 'main');

    return origin;
  }

  /** Commits `files` on origin's `branch` through a throwaway clone and returns the commit, which this repo lacks. */
  advanceOriginBranch(branch: string, input: CommitInput): string {
    const origin = this.requireOrigin();
    const clone = makeTempDir('fac-clone-');
    try {
      runGit(clone, ['clone', '-q', '-b', branch, origin, '.']);
      configureCommitter(clone);
      this.commitIn(clone, input);
      runGit(clone, ['push', '-q', 'origin', branch]);

      return runGit(clone, ['rev-parse', 'HEAD']);
    } finally {
      fs.rmSync(clone, { recursive: true, force: true });
    }
  }

  /** Commits `files` on origin's main through a throwaway clone, as a task merged elsewhere would. */
  advanceOriginMain(input: CommitInput): void {
    this.advanceOriginBranch('main', input);
  }

  /** A clone of origin on main, with the committer set; remove() deletes it. */
  cloneOrigin(): string {
    const clone = makeTempDir('fac-clone-');
    this.clones.push(clone);
    runGit(clone, ['clone', '-q', '-b', 'main', this.requireOrigin(), '.']);
    configureCommitter(clone);

    return clone;
  }

  commitAll(message: string): void {
    this.commitIn(this.root, { files: {}, message });
  }

  /** Writes `files` in another checkout, such as a task worktree, and commits every change there. */
  commitIn(checkout: string, input: CommitInput): void {
    for (const [relativePath, content] of Object.entries(input.files)) {
      writeFileUnder(checkout, relativePath, content);
    }
    runGit(checkout, ['add', '-A']);
    runGit(checkout, ['commit', '-q', '-m', input.message]);
  }

  git(...args: string[]): string {
    return runGit(this.root, args);
  }

  /** Runs git in another checkout, such as a task worktree. */
  gitIn(checkout: string, ...args: string[]): string {
    return runGit(checkout, args);
  }

  loadConfig(): FactoryConfig {
    return loadFactoryConfig(this.paths);
  }

  /** Runs git in the bare origin. */
  originGit(...args: string[]): string {
    return runGit(this.requireOrigin(), args);
  }

  /** Also removes the bare origin and the clones of it, when present. */
  remove(): void {
    fs.rmSync(this.root, { recursive: true, force: true });

    for (const clone of this.clones) {
      fs.rmSync(clone, { recursive: true, force: true });
    }
    if (this.origin !== undefined) {
      fs.rmSync(this.origin, { recursive: true, force: true });
    }
  }

  writeFile(relativePath: string, content: Uint8Array | string): void {
    writeFileUnder(this.root, relativePath, content);
  }

  private requireOrigin(): string {
    if (this.origin === undefined) {
      throw new Error('TempRepo has no bare origin; call addBareOrigin() first');
    }

    return this.origin;
  }

  private writeFactory(input: TempRepoInput): void {
    this.writeFile('.factory/.gitignore', 'worktrees/\ntasks/\nweb.json\n');
    this.writeFile('.factory/factory.yaml', YAML.stringify(input.workflow));

    for (const persona of input.personas) {
      this.writeFile(`.factory/personas/${persona.name}.yaml`, YAML.stringify(persona));
    }
  }
}

function makeTempDir(prefix: string): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/** Git's stderr stays out of the test output; a failed command's error message includes it. */
function runGit(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
}

const COMMITTER_CONFIG = `[user]
\temail = fac-test@example.com
\tname = fac test
[commit]
\tgpgsign = false
`;

/**
 * Pins identity and signing so commits never depend on the machine's global git config. Appends to the config file
 * because `git config` starts a process per key, and every repo of every test needs them.
 */
function configureCommitter(checkout: string): void {
  fs.appendFileSync(path.join(checkout, '.git', 'config'), COMMITTER_CONFIG);
}

function writeFileUnder(root: string, relativePath: string, content: Uint8Array | string): void {
  const file = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
