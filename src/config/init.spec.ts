import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { formatPersonas } from '../cli/commands/inspect/inspect-commands.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { initFactory, packageDefaultsDir } from './init.js';
import { loadFactoryConfig } from './loader.js';

describe('initFactory', () => {
  let root: string;
  let paths: FactoryPaths;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-init-'));
    paths = new FactoryPaths(root);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('copies every shipped default and writes the gitignore', () => {
    const result = initFactory(paths, { force: false });

    expect(result.skipped).toEqual([]);
    expect(result.created).toContain('.factory/factory.yaml');
    expect(result.created).toContain('.factory/personas/builder.yaml');
    expect(result.created).toContain('.factory/context/README.md');
    expect(result.created).toContain('.factory/.gitignore');
    expect(fs.readFileSync(path.join(paths.factoryDir, '.gitignore'), 'utf8')).toBe('worktrees/\ntasks/\nweb.json\n');

    expect(fs.readFileSync(paths.workflowFile, 'utf8')).toBe(
      fs.readFileSync(path.join(packageDefaultsDir(), 'factory.yaml'), 'utf8')
    );
  });

  it('ships the onboarder persona', () => {
    initFactory(paths, { force: false });

    const config = loadFactoryConfig(paths);

    expect(config.personas.get('onboarder')).toMatchObject({
      runner: 'claude',
      permissions: 'task-files',
      reads: ['brief.md'],
      writes: [],
    });

    expect(
      formatPersonas(config)
        .split('\n')
        .find(line => line.startsWith('onboarder'))
    ).toContain('claude');
  });

  it('keeps existing files unless forced', () => {
    initFactory(paths, { force: false });
    fs.writeFileSync(paths.workflowFile, 'customized');

    const second = initFactory(paths, { force: false });

    expect(second.created).toEqual([]);
    expect(second.skipped).toContain('.factory/factory.yaml');
    expect(fs.readFileSync(paths.workflowFile, 'utf8')).toBe('customized');
  });

  it('overwrites existing files when forced', () => {
    initFactory(paths, { force: false });
    fs.writeFileSync(paths.workflowFile, 'customized');

    const forced = initFactory(paths, { force: true });

    expect(forced.skipped).toEqual([]);
    expect(forced.created).toContain('.factory/factory.yaml');
    expect(fs.readFileSync(paths.workflowFile, 'utf8')).not.toBe('customized');
  });

  it('leaves files it does not ship untouched', () => {
    fs.mkdirSync(paths.personasDir, { recursive: true });
    fs.writeFileSync(path.join(paths.personasDir, 'builder.local.md'), 'mine');

    initFactory(paths, { force: true });

    expect(fs.readFileSync(path.join(paths.personasDir, 'builder.local.md'), 'utf8')).toBe('mine');
  });
});
