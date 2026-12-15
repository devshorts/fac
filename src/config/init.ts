import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { FactoryPaths } from '../paths/factory-paths.js';

export interface InitResult {
  /** Paths relative to the repo root. */
  created: string[];
  skipped: string[];
}

const GITIGNORE_CONTENT = 'worktrees/\ntasks/\nweb.json\n';

/** This file lives in src/config or dist/config; the package root is two levels up. */
export function packageDefaultsDir(): string {
  return fileURLToPath(new URL('../../defaults', import.meta.url));
}

/** The factory skill shipped with the package. */
export function packageSkillFile(): string {
  return fileURLToPath(new URL('../../skill/SKILL.md', import.meta.url));
}

export function initFactory(paths: FactoryPaths, options: { force: boolean }): InitResult {
  const result: InitResult = { created: [], skipped: [] };
  const writer = new FactoryFileWriter(paths, options.force, result);

  const defaultsDir = packageDefaultsDir();
  for (const relative of listFilesRecursive(defaultsDir)) {
    writer.write(relative, fs.readFileSync(path.join(defaultsDir, relative), 'utf8'));
  }
  writer.write('.gitignore', GITIGNORE_CONTENT);

  return result;
}

class FactoryFileWriter {
  constructor(
    private readonly paths: FactoryPaths,
    private readonly force: boolean,
    private readonly result: InitResult,
  ) {}

  write(relativeToFactory: string, content: string): void {
    const target = path.join(this.paths.factoryDir, relativeToFactory);
    const reported = path.relative(this.paths.repoRoot, target);
    if (fs.existsSync(target) && !this.force) {
      this.result.skipped.push(reported);
      return;
    }

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    this.result.created.push(reported);
  }
}

function listFilesRecursive(root: string): string[] {
  return fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
    .sort();
}
