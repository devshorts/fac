import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { FactoryPaths } from '../paths/factory-paths.js';
import { packageDefaultsDir } from './init.js';
import { loadFactoryConfig } from './loader.js';

const REPO_ROOT = path.dirname(packageDefaultsDir());

describe("this repo's own .factory/factory.yaml", () => {
  it('sets vars.check to its check and build commands', () => {
    const config = loadFactoryConfig(new FactoryPaths(REPO_ROOT));

    expect(config.workflow.vars.check).toBe('pnpm check && pnpm build');
  });

  it('keeps the ci and merge gates automatic', () => {
    const { stages } = loadFactoryConfig(new FactoryPaths(REPO_ROOT)).workflow;

    expect(stages.find(stage => stage.name === 'ci')?.gate).toBe('auto');
    expect(stages.find(stage => stage.name === 'merge')?.gate).toBe('auto');
  });

  it('documents maxParallel', () => {
    const text = fs.readFileSync(path.join(REPO_ROOT, '.factory', 'factory.yaml'), 'utf8');

    expect(text).toContain(
      '# maxParallel: how many agents may work at once; fac starts queued tasks up to this cap (default 3).'
    );

    expect(text).toMatch(/^maxParallel: [1-9]\d*$/m);
  });
});
