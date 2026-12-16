import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

import { packageDefaultsDir } from './init.js';

interface CiWorkflow {
  on: Record<string, unknown>;
  jobs: Record<string, { 'runs-on': string; strategy: { matrix: { os: string } } }>;
}

function ciWorkflow(): CiWorkflow {
  const file = path.join(path.dirname(packageDefaultsDir()), '.github', 'workflows', 'ci.yml');

  return YAML.parse(fs.readFileSync(file, 'utf8')) as CiWorkflow;
}

describe("this repo's ci workflow", () => {
  it('runs on pull requests, pushes to main and by hand', () => {
    expect(ciWorkflow().on).toEqual({ pull_request: null, push: { branches: ['main'] }, workflow_dispatch: null });
  });

  it('runs pull requests on ubuntu only and everything else on macOS too', () => {
    const check = ciWorkflow().jobs.check;

    expect(check?.['runs-on']).toBe('${{ matrix.os }}');

    expect(check?.strategy.matrix.os).toBe(
      '${{ fromJSON(github.event_name == \'pull_request\' && \'["ubuntu-latest"]\' || \'["ubuntu-latest", "macos-latest"]\') }}'
    );
  });
});
