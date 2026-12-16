import { describe, expect, it } from 'vitest';

import type { RunRecord } from '../tasks/task-state.js';

import { taskView } from '../testing/fake-factory-app.js';
import { RunTimes } from '../testing/run-times.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { timedRuns } from './timed-runs.js';

const { run } = RunTimes;

function statesOf(runs: RunRecord[]): string[] {
  const view = taskView('T-001', { status: 'running', stage: 'taste', runs });

  return timedRuns({ view, config: new TastingWorkflow().config(), now: RunTimes.at(1000) }).map(({ state }) => state);
}

/** A run of salt, which owes a verdict. */
function tasted(record: Partial<RunRecord> = {}): RunRecord {
  return run({
    stage: 'taste',
    persona: 'salt',
    round: 1,
    verdict: 'pass',
    sessionId: 'salt-1',
    from: 0,
    to: 5,
    ...record,
  });
}

describe('timedRuns states', () => {
  it.each<{ name: string; record: RunRecord; state: string }>([
    { name: 'a pass', record: tasted(), state: 'passed' },
    { name: 'a failed verdict', record: tasted({ verdict: 'fail' }), state: 'failed' },
    { name: 'a verdict that is owed', record: tasted({ verdict: undefined }), state: 'failed' },
    { name: 'a crash', record: tasted({ verdict: undefined, exitCode: 2 }), state: 'failed' },
    {
      name: 'a killed process',
      record: tasted({ verdict: undefined, exitCode: null }),
      state: 'stopped',
    },
    {
      name: 'a persona that owes no verdict',
      record: run({ stage: 'taste', persona: 'chef', from: 0, to: 5 }),
      state: 'passed',
    },
    {
      name: 'a failed verdict of a persona that owes none',
      record: run({ stage: 'taste', persona: 'chef', from: 0, to: 5, verdict: 'fail' }),
      state: 'passed',
    },
    {
      name: 'a failed verdict of a persona the config no longer has',
      record: run({ stage: 'taste', persona: 'baker', from: 0, to: 5, verdict: 'fail' }),
      state: 'failed',
    },
    { name: 'a failed command', record: run({ stage: 'taste', from: 0, to: 5, exitCode: 1 }), state: 'failed' },
  ])('$name', ({ record, state }) => {
    expect(statesOf([record])).toEqual([state]);
  });

  it.each([
    { name: 'a message keeps the pass', exitCode: 0, state: 'passed' },
    { name: 'a crash shows, because it may be a reply', exitCode: 1, state: 'failed' },
  ])('follows up on a stage with one persona: $name', ({ exitCode, state }) => {
    const session = { stage: 'serve', persona: 'salt', sessionId: 's1' };
    const first = run({ ...session, from: 0, to: 5, verdict: 'pass' });

    expect(statesOf([first, run({ ...session, from: 9, to: 12, exitCode })])).toEqual(['passed', state]);
  });
});
