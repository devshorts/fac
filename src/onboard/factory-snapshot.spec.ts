import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { snapshotFactoryDir } from './factory-snapshot.js';

describe('snapshotFactoryDir', () => {
  let root: string;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-snapshot-')));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function write(relative: string, content: string): void {
    const file = path.join(root, '.factory', relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  function listed(dir: string): string[] {
    return fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
      .sort();
  }

  it('copies every file byte for byte except top-level tasks/ and worktrees/ and symlinks', () => {
    write('factory.yaml', 'stages: []\n');
    write('context/repo.md', '- facts\n');
    write('context/tasks/kept.md', 'nested tasks folder is kept\n');
    write('tasks/T-001/state.yaml', 'x');
    write('worktrees/T-001/README.md', 'x');
    fs.symlinkSync('/etc/hosts', path.join(root, '.factory', 'context', 'link.md'));
    const target = path.join(root, 'current');

    snapshotFactoryDir({ factoryDir: path.join(root, '.factory'), target });

    expect(listed(target)).toEqual(['context/repo.md', 'context/tasks/kept.md', 'factory.yaml']);
    expect(fs.readFileSync(path.join(target, 'context/repo.md'), 'utf8')).toBe('- facts\n');
  });
});
