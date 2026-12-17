import { describe, expect, it, vi } from 'vitest';

import type { TaskDetailResponse } from '../../src/web/web-api-contracts.js';

import { FactoryPaths } from '../../src/paths/factory-paths.js';
import { FakeFactoryApp, taskView, type TaskViewOptions } from '../../src/testing/fake-factory-app.js';
import { GateFixture } from '../../src/testing/gate-fixture.js';
import { RunTimes } from '../../src/testing/run-times.js';
import { TastingWorkflow } from '../../src/testing/tasting-workflow.js';
import { RunLogCaches } from '../../src/web/run-log-caches.js';
import { buildTaskDetailResponse } from '../../src/web/task-detail-response.js';
import { detailPollMs } from './detail-poll.js';

const COOKED = RunTimes.run({ stage: 'cook', persona: 'chef', from: 0, to: 60 });
const TASTING = RunTimes.run({ stage: 'taste', persona: 'salt', from: 60 });

function detailOf(task: TaskViewOptions): TaskDetailResponse {
  const view = taskView('T-001', { stage: 'taste', ...task });
  const app = new FakeFactoryApp(new FactoryPaths('/nonexistent'), [view], new TastingWorkflow().config());
  vi.spyOn(app, 'gateQuestions').mockReturnValue(GateFixture.validGate('taste'));

  return buildTaskDetailResponse(app, new RunLogCaches(app), { view, now: RunTimes.at(100) });
}

describe('detailPollMs', () => {
  it.each<{ name: string; task: TaskViewOptions | undefined; pollMs: false | number }>([
    { name: 'a run in progress', task: { status: 'running', runs: [COOKED, TASTING] }, pollMs: 1000 },
    { name: 'a dead driver', task: { status: 'running', stale: true, runs: [COOKED, TASTING] }, pollMs: 30_000 },
    { name: 'a gate', task: { status: 'awaiting_gate', runs: [COOKED] }, pollMs: 30_000 },
    { name: 'a done task', task: { status: 'done', runs: [COOKED] }, pollMs: false },
    {
      name: 'a done task that answers a message',
      task: { status: 'done', driverAlive: true, runs: [COOKED, TASTING] },
      pollMs: false,
    },
    { name: 'a cancelled task', task: { status: 'cancelled', runs: [COOKED] }, pollMs: false },
    { name: 'no runs', task: { status: 'ready' }, pollMs: false },
    { name: 'no data', task: undefined, pollMs: false },
  ])('is $pollMs for $name', ({ task, pollMs }) => {
    expect(detailPollMs(task === undefined ? undefined : detailOf(task))).toBe(pollMs);
  });
});
