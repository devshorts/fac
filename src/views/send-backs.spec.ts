import { describe, expect, it } from 'vitest';

import type { InboxEvent, RunRecord } from '../tasks/task-state.js';

import { taskView } from '../testing/fake-factory-app.js';
import { RunTimes } from '../testing/run-times.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { taskVisits, type Visits } from './send-backs.js';
import { timedRuns } from './timed-runs.js';

interface Scene {
  /** The stage the task stands at. */
  readonly stage: string;
  readonly runs: RunRecord[];
  readonly events?: readonly InboxEvent[];
}

const { run, iso } = RunTimes;

/** The visits of a task in the cook, taste, plate, serve workflow. */
function visitsOf({ stage, runs, events = [] }: Scene): Visits {
  const config = new TastingWorkflow().config();
  const view = taskView('T-001', { status: 'running', stage, runs });
  const order = config.workflow.stages.map(({ name }) => name);

  return taskVisits(timedRuns({ view, config, now: RunTimes.at(1000) }), { order, stage, events });
}

describe('taskVisits', () => {
  const COOKED = run({ stage: 'cook', persona: 'chef', from: 0, to: 60 });
  const FAILED_TASTE = run({ stage: 'taste', persona: 'heat', verdict: 'fail', from: 60, to: 70 });
  const FIXED_COOK = run({ stage: 'cook', persona: 'chef', from: 80, to: 90 });

  it.each<{ name: string; scene: Scene; sendBacks: number; afterSendBack: boolean[] }>([
    {
      name: 'a failed verdict',
      scene: { stage: 'cook', runs: [COOKED, FAILED_TASTE, FIXED_COOK] },
      sendBacks: 1,
      afterSendBack: [false, true],
    },
    {
      name: 'the run that follows has not started',
      scene: { stage: 'cook', runs: [COOKED, FAILED_TASTE] },
      sendBacks: 1,
      afterSendBack: [false],
    },
    {
      name: 'setup runs first in the earlier stage',
      scene: {
        stage: 'cook',
        runs: [COOKED, FAILED_TASTE, run({ stage: 'cook', kind: 'setup', from: 72, to: 75 }), FIXED_COOK],
      },
      sendBacks: 1,
      afterSendBack: [false, true, true],
    },
    {
      name: 'the failure that blocks a task stays in its stage',
      scene: { stage: 'taste', runs: [COOKED, FAILED_TASTE] },
      sendBacks: 0,
      afterSendBack: [false],
    },
    {
      name: 'resume --from is not a send-back',
      scene: {
        stage: 'cook',
        runs: [COOKED, FAILED_TASTE, FIXED_COOK],
        events: [{ type: 'resume', from: 'cook', at: iso(75) }],
      },
      sendBacks: 0,
      afterSendBack: [false, false],
    },
    {
      name: 'a resume without a stage keeps the count',
      scene: {
        stage: 'cook',
        runs: [COOKED, FAILED_TASTE, FIXED_COOK],
        events: [{ type: 'resume', at: iso(75) }],
      },
      sendBacks: 1,
      afterSendBack: [false, true],
    },
    {
      name: 'a resume --from after the fix does not undo it',
      scene: {
        stage: 'cook',
        runs: [COOKED, FAILED_TASTE, FIXED_COOK],
        events: [{ type: 'resume', from: 'cook', at: iso(95) }],
      },
      sendBacks: 1,
      afterSendBack: [false, true],
    },
  ])('counts send-backs from the runs: $name', ({ scene, sendBacks, afterSendBack }) => {
    const visits = visitsOf(scene);
    const cookRuns = scene.runs.filter(({ stage }) => stage === 'cook');

    expect(visits.sendBacks.get('taste') ?? 0).toBe(sendBacks);
    expect(cookRuns.map(({ runId }) => visits.afterSendBack.has(runId))).toEqual(afterSendBack);
  });
});
