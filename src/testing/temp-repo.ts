import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import YAML from 'yaml';
import type { z } from 'zod';

import { loadFactoryConfig } from '../config/loader.js';
import type { FactoryConfig, PersonaSchema, WorkflowSchema } from '../config/schema.js';
import { FactoryPaths } from '../paths/factory-paths.js';

export type WorkflowInput = z.input<typeof WorkflowSchema>;
export type PersonaInput = z.input<typeof PersonaSchema>;

export interface TempRepoInput {
  workflow: WorkflowInput;
  personas: PersonaInput[];
}

/** A throwaway git repo with one commit on main and a committed .factory folder. */
export class TempRepo {
  readonly paths: FactoryPaths;

  private constructor(readonly root: string) {
    this.paths = new FactoryPaths(root);
  }

  static create(input: TempRepoInput): TempRepo {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-repo-')));
    const repo = new TempRepo(root);
    repo.git('init', '-q', '-b', 'main');
    repo.git('config', 'user.email', 'fac-test@example.com');
    repo.git('config', 'user.name', 'fac test');
    repo.git('config', 'commit.gpgsign', 'false');
    repo.writeFile('README.md', '# temp repo\n');
    repo.writeFactory(input);
    repo.commitAll('initial commit');
    return repo;
  }

  loadConfig(): FactoryConfig {
    return loadFactoryConfig(this.paths);
  }

  git(...args: string[]): string {
    return execFileSync('git', args, { cwd: this.root, encoding: 'utf8' }).trim();
  }

  writeFile(relativePath: string, content: string): void {
    const file = path.join(this.root, relativePath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  commitAll(message: string): void {
    this.git('add', '-A');
    this.git('commit', '-q', '-m', message);
  }

  remove(): void {
    fs.rmSync(this.root, { recursive: true, force: true });
  }

  private writeFactory(input: TempRepoInput): void {
    this.writeFile('.factory/.gitignore', 'worktrees/\ntasks/\n');
    this.writeFile('.factory/factory.yaml', YAML.stringify(input.workflow));
    for (const persona of input.personas) {
      this.writeFile(`.factory/personas/${persona.name}.yaml`, YAML.stringify(persona));
    }
  }
}
