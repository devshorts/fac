import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

import { packageDefaultsDir } from './init.js';

interface CiWorkflow {
  on: Record<string, unknown>;
  jobs: Record<string, { 'runs-on': string }>;
}

function ciWorkflow(): CiWorkflow {
  const file = path.join(path.dirname(packageDefaultsDir()), '.github', 'workflows', 'ci.yml');

  return YAML.parse(fs.readFileSync(file, 'utf8')) as CiWorkflow;
}

describe("this repo's ci workflow", () => {
  it('runs on pull requests and pushes to main', () => {
    expect(ciWorkflow().on).toEqual({ pull_request: null, push: { branches: ['main'] } });
  });

  it('runs on ubuntu only', () => {
    expect(ciWorkflow().jobs.check?.['runs-on']).toBe('ubuntu-latest');
  });
});
