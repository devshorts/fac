import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../../../testing/engine-fixtures.js';
import { hasPublishedBranch } from './published-branch.js';

const workflow = EngineFixtures.workflow({
  stages: [
    { name: 'build', description: 'Build', run: 'true' },
    { name: 'pr', description: 'Open PR', run: 'true', publishesBranch: true },
  ],
});

const startedAt = '2026-01-01T00:00:00.000Z';

describe('hasPublishedBranch', () => {
  it.each([
    { name: 'a passed run of the publishing stage', run: { stage: 'pr', kind: 'command' as const }, expected: true },
    { name: 'a failed run of it', run: { stage: 'pr', kind: 'command' as const, exitCode: 1 }, expected: false },
    { name: 'a skipped run of it', run: { stage: 'pr', kind: 'skipped' as const }, expected: false },
    { name: 'a passed run of another stage', run: { stage: 'build', kind: 'command' as const }, expected: false },
  ])('$name -> $expected', ({ run, expected }) => {
    expect(hasPublishedBranch(workflow, { runs: [EngineFixtures.run({ ...run, startedAt })] })).toBe(expected);
  });

  it('stays true after the task is sent back and the stage fails', () => {
    const passed = EngineFixtures.run({ stage: 'pr', kind: 'command', startedAt });
    const failed = { ...passed, runId: 'second', exitCode: 1 };

    expect(hasPublishedBranch(workflow, { runs: [passed, failed] })).toBe(true);
  });
});
