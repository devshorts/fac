import { describe, expect, it } from 'vitest';

import type { Stage } from '../../config/schema.js';
import type { RunRecord, TaskSizing } from '../../tasks/task-state.js';

import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { requireStage } from './stage-lookup.js';
import { stageSkipReason } from './stage-skip.js';

const AT = '2026-01-01T00:00:00.000Z';

function stage(fields: Partial<Pick<Stage, 'sizes' | 'skipUnless' | 'skipWhen'>>): Stage {
  const workflow = EngineFixtures.workflow({
    stages: [
      { name: 'critique', description: 'Critique', persona: 'critic' },
      { name: 'synth', description: 'Synth', persona: 'synthesizer', ...fields },
    ],
  });

  return requireStage(workflow, 'synth');
}

function critique(overrides: Partial<RunRecord> = {}): RunRecord {
  return EngineFixtures.run({ stage: 'critique', startedAt: AT, ...overrides });
}

const SKIP_UNLESS = { skipUnless: { stage: 'critique', signal: 'FINDINGS' } };
const SMALL: TaskSizing = { value: 'small', source: 'given' };
const LARGE: TaskSizing = { value: 'large', source: 'signal' };
const SKIP_WHEN: Pick<Stage, 'skipWhen'> = { skipWhen: 'sizeSet' };
const SIZE_SET_REASON = 'skipWhen sizeSet: size small was set by --size';
const NO_CHANGES = { by: 'planner', stage: 'critique', reason: 'works as designed' };
const CONFLICT_REASON = 'rebase conflict at "pr": only the conflict fix is new';

describe('stageSkipReason', () => {
  it.each([
    { name: 'no sizes', stage: stage({}), size: SMALL, runs: [], expected: undefined },
    {
      name: 'size in the list',
      stage: stage({ sizes: ['medium', 'large'] }),
      size: LARGE,
      runs: [],
      expected: undefined,
    },
    {
      name: 'size not in the list',
      stage: stage({ sizes: ['medium', 'large'] }),
      size: SMALL,
      runs: [],
      expected: 'size small is not in [medium, large]',
    },
    {
      name: 'unsized task runs a sized stage',
      stage: stage({ sizes: ['large'] }),
      size: undefined,
      runs: [],
      expected: undefined,
    },
    {
      name: 'referenced run said YES',
      stage: stage(SKIP_UNLESS),
      size: undefined,
      runs: [critique({ flags: { FINDINGS: true } })],
      expected: undefined,
    },
    {
      name: 'referenced run said NO',
      stage: stage(SKIP_UNLESS),
      size: undefined,
      runs: [critique({ flags: { FINDINGS: false } })],
      expected: '"critique" reported FINDINGS: NO',
    },
    {
      name: 'referenced run gave no flag',
      stage: stage(SKIP_UNLESS),
      size: undefined,
      runs: [critique()],
      expected: undefined,
    },
    {
      name: 'the latest referenced run counts',
      stage: stage(SKIP_UNLESS),
      size: undefined,
      runs: [critique({ runId: 'a', flags: { FINDINGS: false } }), critique({ runId: 'b', flags: { FINDINGS: true } })],
      expected: undefined,
    },
    {
      name: 'referenced stage never ran',
      stage: stage(SKIP_UNLESS),
      size: undefined,
      runs: [],
      expected: undefined,
    },
    {
      name: 'referenced stage was skipped by size',
      stage: stage(SKIP_UNLESS),
      size: SMALL,
      runs: [critique({ kind: 'skipped', logPath: undefined, skipReason: 'size small is not in [large]' })],
      expected: undefined,
    },
    {
      name: 'every persona of the latest round said NO',
      stage: stage(SKIP_UNLESS),
      size: undefined,
      runs: [
        critique({ runId: 'a', persona: 'salt', round: 1, flags: { FINDINGS: true } }),
        critique({ runId: 'b', persona: 'salt', round: 2, flags: { FINDINGS: false } }),
        critique({ runId: 'c', persona: 'heat', round: 2, flags: { FINDINGS: false } }),
      ],
      expected: '"critique" reported FINDINGS: NO',
    },
    {
      name: 'a persona that ran a late message counts as no signal',
      stage: stage(SKIP_UNLESS),
      size: undefined,
      runs: [
        critique({ runId: 'a', persona: 'salt', round: 1, flags: { FINDINGS: false } }),
        critique({ runId: 'b', persona: 'salt', round: 1 }),
        critique({ runId: 'c', persona: 'heat', round: 1, flags: { FINDINGS: false } }),
      ],
      expected: undefined,
    },
    {
      name: 'size takes precedence over skipUnless',
      stage: stage({ sizes: ['large'], ...SKIP_UNLESS }),
      size: SMALL,
      runs: [],
      expected: 'size small is not in [large]',
    },
    {
      name: 'skipWhen sizeSet skips a given size',
      stage: stage(SKIP_WHEN),
      size: SMALL,
      runs: [],
      expected: SIZE_SET_REASON,
    },
    {
      name: 'skipWhen sizeSet runs for a size from a signal',
      stage: stage(SKIP_WHEN),
      size: LARGE,
      runs: [],
      expected: undefined,
    },
    {
      name: 'skipWhen sizeSet runs for an unsized task',
      stage: stage(SKIP_WHEN),
      size: undefined,
      runs: [],
      expected: undefined,
    },
    {
      name: 'size takes precedence over skipWhen',
      stage: stage({ sizes: ['large'], ...SKIP_WHEN }),
      size: SMALL,
      runs: [],
      expected: 'size small is not in [large]',
    },
    {
      name: 'skipWhen takes precedence over skipUnless',
      stage: stage({ ...SKIP_WHEN, ...SKIP_UNLESS }),
      size: SMALL,
      runs: [critique({ flags: { FINDINGS: false } })],
      expected: SIZE_SET_REASON,
    },
  ])('$name', ({ stage: subject, size, runs, expected }) => {
    expect(stageSkipReason({ stage: subject, task: { size, runs } })).toBe(expected);
  });

  it.each([
    { name: 'a conflict fix skips a listed stage', stage: stage({}), expected: CONFLICT_REASON },
    { name: 'a conflict fix takes precedence over skipUnless', stage: stage(SKIP_UNLESS), expected: CONFLICT_REASON },
    { name: 'a conflict fix takes precedence over skipWhen', stage: stage(SKIP_WHEN), expected: CONFLICT_REASON },
    {
      name: 'size takes precedence over a conflict fix',
      stage: stage({ sizes: ['large'] }),
      expected: 'size small is not in [large]',
    },
  ])('$name', ({ stage: subject, expected }) => {
    const task = { size: SMALL, runs: [], conflictFix: { stage: 'pr', skips: ['synth'] } };

    expect(stageSkipReason({ stage: subject, task })).toBe(expected);
  });

  it('a conflict fix does not skip an unlisted stage', () => {
    const task = { size: SMALL, runs: [], conflictFix: { stage: 'pr', skips: ['critique'] } };

    expect(stageSkipReason({ stage: stage({}), task })).toBeUndefined();
  });

  it.each([
    { name: 'a stage that fits', stage: stage({}) },
    { name: 'a stage its size skips', stage: stage({ sizes: ['large'] }) },
    { name: 'a stage a signal would run', stage: stage(SKIP_UNLESS) },
  ])('a task that needs no change skips $name', ({ stage: subject }) => {
    expect(stageSkipReason({ stage: subject, task: { size: SMALL, runs: [], noChanges: NO_CHANGES } })).toBe(
      'no change is needed'
    );
  });

  it('a task that needs no change runs cleanup whatever its size', () => {
    const workflow = EngineFixtures.workflow({
      stages: [{ name: 'cleanup', description: 'Clean up', action: 'cleanup', sizes: ['large'] }],
    });

    const task = { size: SMALL, runs: [], noChanges: NO_CHANGES };

    expect(stageSkipReason({ stage: requireStage(workflow, 'cleanup'), task })).toBeUndefined();
  });
});
