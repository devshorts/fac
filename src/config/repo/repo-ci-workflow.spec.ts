import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';

import { packageDefaultsDir } from '../init.js';

interface CiWorkflow {
  on: Record<string, unknown>;
  concurrency?: unknown;
  jobs: Record<
    string,
    { 'runs-on': string; name?: string; needs?: string[]; strategy?: { matrix: { shard: number[] } } }
  >;
}

const AGGREGATE_JOB = 'all-required';

function ciWorkflow(): CiWorkflow {
  const file = path.join(path.dirname(packageDefaultsDir()), '.github', 'workflows', 'ci.yml');

  return YAML.parse(fs.readFileSync(file, 'utf8')) as CiWorkflow;
}

describe("this repo's ci workflow", () => {
  it('runs on pull requests and pushes to main', () => {
    expect(ciWorkflow().on).toEqual({ pull_request: null, push: { branches: ['main'] } });
  });

  it('runs on ubuntu only', () => {
    for (const job of Object.values(ciWorkflow().jobs)) {
      expect(job['runs-on']).toBe('ubuntu-latest');
    }
  });

  it('splits the tests into eight shards', () => {
    const job = ciWorkflow().jobs.test;

    expect(job?.strategy?.matrix.shard).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(job?.name).toBe('test (${{ matrix.shard }}/8)');
    expect(job).toHaveProperty('steps', expect.arrayContaining([{ run: 'pnpm test --shard=${{ matrix.shard }}/8' }]));
  });

  it('runs every commit to the end', () => {
    expect(ciWorkflow()).not.toHaveProperty('concurrency');
  });

  it('gathers every other job under the one check branch protection requires', () => {
    const { jobs } = ciWorkflow();
    const others = Object.keys(jobs).filter(name => name !== AGGREGATE_JOB);

    expect(jobs[AGGREGATE_JOB]?.name).toBe('All required checks');
    expect(jobs[AGGREGATE_JOB]?.needs?.toSorted()).toEqual(others.toSorted());
  });
});
