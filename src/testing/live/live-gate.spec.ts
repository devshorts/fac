import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { isLiveGateOpen, LIVE_GATE_ENV } from './live-gate.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

const LIVE_SPEC_FILES = [
  'src/runners/claude-runner.live.spec.ts',
  'src/runners/agy-runner.live.spec.ts',
  'src/engine/driver/driver.live.spec.ts',
];

interface TestGlobs {
  include?: string[];
  exclude?: string[];
}

interface TestConfig extends TestGlobs {
  projects?: { test?: TestGlobs }[];
}

/** The include/exclude globs of the config, or of each of its projects. */
async function loadTestGlobs(configFile: string): Promise<TestGlobs[]> {
  const module = (await import(pathToFileURL(path.join(REPO_ROOT, configFile)).href)) as {
    default: { test?: TestConfig };
  };

  const test = module.default.test ?? {};

  return test.projects === undefined ? [test] : test.projects.map(project => project.test ?? {});
}

/** True when any project collects the file. */
function collects(projects: TestGlobs[], file: string): boolean {
  return projects.some(globs => {
    const included = (globs.include ?? []).some(glob => path.matchesGlob(file, glob));
    const excluded = (globs.exclude ?? []).some(glob => path.matchesGlob(file, glob));

    return included && !excluded;
  });
}

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

describe('live test gate', () => {
  it('opens only for FAC_LIVE=1', () => {
    expect(isLiveGateOpen('1')).toBe(true);

    for (const value of [undefined, '', '0', 'true', ' 1', 'yes']) {
      expect(isLiveGateOpen(value)).toBe(false);
    }
  });

  it('lists every live test file that exists', () => {
    expect(fs.globSync('src/**/*.live.spec.ts', { cwd: REPO_ROOT }).sort()).toEqual([...LIVE_SPEC_FILES].sort());
  });

  it('keeps live test files out of the default vitest config', async () => {
    const globs = await loadTestGlobs('vitest.config.ts');

    expect(collects(globs, 'src/engine/driver/driver.spec.ts')).toBe(true);

    for (const file of LIVE_SPEC_FILES) {
      expect(collects(globs, file), `collects ${file}`).toBe(false);
    }
  });

  it('collects only live test files in the live vitest config', async () => {
    const globs = await loadTestGlobs('vitest.live.config.ts');

    expect(collects(globs, 'src/engine/driver/driver.spec.ts')).toBe(false);

    for (const file of LIVE_SPEC_FILES) {
      expect(collects(globs, file), `collects ${file}`).toBe(true);
    }
  });

  it('is opened only by the test:live script', () => {
    const scripts = (JSON.parse(readRepoFile('package.json')) as { scripts: Record<string, string> }).scripts;
    const opening = Object.entries(scripts).filter(([, command]) => command.includes(LIVE_GATE_ENV));

    expect(opening).toEqual([['test:live', `${LIVE_GATE_ENV}=1 vitest run --config vitest.live.config.ts`]]);
  });

  it('is never run or opened by CI', () => {
    const workflow = readRepoFile('.github/workflows/ci.yml');

    expect(workflow).not.toContain('test:live');
    expect(workflow).not.toContain(LIVE_GATE_ENV);
  });
});
