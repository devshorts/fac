import { describe, expect, it } from 'vitest';

import type { Workflow } from '../../../config/schema.js';
import type { InboxEvent, TaskState } from '../../../tasks/task-state.js';
import type { StageResult } from '../../engine-contracts.js';

import { EngineFixtures, FIXTURE_NOW } from '../../../testing/engine-fixtures.js';
import { ShippedConfig } from '../../../testing/shipped-config.js';
import { requireStage } from '../../workflow/stage-lookup.js';
import { stageSkipReason } from '../../workflow/stage-skip.js';
import { applyInboxEvent, applyStageResult } from '../transitions.js';

const AT = '2026-01-01T12:00:00.000Z';

const CONFLICT: StageResult = {
  kind: 'conflict',
  reason: 'command exited with code 1',
  files: ['a.ts', 'b.ts'],
  failureContext: 'rebase conflict: x; conflicting files:\na.ts\nb.ts',
};

const FAIL: StageResult = { kind: 'fail', reason: 'push failed', failureContext: 'tail' };

const shipped = ShippedConfig.load().workflow;

const buildGated = EngineFixtures.workflow({
  ...shipped,
  stages: shipped.stages.map(stage => (stage.name === 'build' ? { ...stage, gate: 'human' } : stage)),
});

function apply(task: TaskState, result: StageResult, over: Workflow = shipped): TaskState {
  return applyStageResult({ task, workflow: over, result, now: FIXTURE_NOW });
}

function send(task: TaskState, event: InboxEvent, over: Workflow = shipped): TaskState {
  return applyInboxEvent({ task, workflow: over, event, now: FIXTURE_NOW }).task;
}

function skipReason(task: TaskState, stage: string): string | undefined {
  return stageSkipReason({ stage: requireStage(shipped, stage), task });
}

/** Passes or skips each stage as the driver would, approving any gate, until the task reaches `stage`. */
function walkTo(stage: string, from: TaskState): TaskState {
  let task = from;
  while (task.stage !== stage) {
    task = apply(task, { kind: skipReason(task, task.stage) === undefined ? 'pass' : 'skipped' });
    if (task.status === 'awaiting_gate') {
      task = send(task, { type: 'approve', stage: task.stage, at: AT });
    }
  }

  return task;
}

function conflictAt(stage: string, over: Workflow = shipped): TaskState {
  return apply(EngineFixtures.task({ stage }), CONFLICT, over);
}

describe('conflict fix on the shipped workflow', () => {
  it.each([
    { stage: 'pr', skips: ['review'] },
    { stage: 'merge', skips: ['review'] },
  ])('a conflict at $stage skips every persona stage before it', ({ stage, skips }) => {
    expect(conflictAt(stage)).toMatchObject({ stage: 'build', conflictFix: { stage, skips } });
  });

  it('a conflict beyond conflictLoops records no fix', () => {
    const blocked = apply(EngineFixtures.task({ stage: 'pr', conflictLoops: { pr: 2 } }), CONFLICT);

    expect(blocked.status).toBe('blocked');
    expect(blocked).not.toHaveProperty('conflictFix');
  });

  it('keeps the fix through pr and drops it on entering merge', () => {
    const atReview = apply(conflictAt('merge'), { kind: 'pass' });
    const atPr = apply(atReview, { kind: 'skipped' });
    const atCi = apply(atPr, { kind: 'pass' });
    const atMerge = apply(atCi, { kind: 'skipped' });

    expect([atReview, atPr, atCi, atMerge].map(task => [task.stage, task.conflictFix?.stage])).toEqual([
      ['review', 'merge'],
      ['pr', 'merge'],
      ['ci', 'merge'],
      ['merge', undefined],
    ]);
  });

  it.each(['pr', 'merge'])('a later fail at %s loops back with a new review', stage => {
    const failed = apply(walkTo(stage, conflictAt(stage)), FAIL);

    expect(failed).toMatchObject({ stage: 'build', status: 'ready', loops: { [stage]: 1 } });
    expect(failed).not.toHaveProperty('conflictFix');
    const built = apply(failed, { kind: 'pass' });
    expect(skipReason(built, 'review')).toBeUndefined();
  });

  it('a pass at a gate and its approval keep the fix', () => {
    const gated = apply(conflictAt('pr', buildGated), { kind: 'pass' }, buildGated);
    const approved = send(gated, { type: 'approve', stage: 'build', at: AT }, buildGated);

    expect(gated).toMatchObject({ status: 'awaiting_gate', conflictFix: { stage: 'pr' } });
    expect(approved).toMatchObject({ stage: 'review', conflictFix: { stage: 'pr' } });
  });

  it('a reply at the gate clears the fix', () => {
    const gated = apply(conflictAt('pr', buildGated), { kind: 'pass' }, buildGated);

    const revised = send(gated, { type: 'reply', stage: 'build', text: 'also rename it', at: AT }, buildGated);

    expect(revised.status).toBe('ready');
    expect(revised).not.toHaveProperty('conflictFix');
  });

  it('a message at the gate keeps the fix', () => {
    const gated = apply(conflictAt('pr', buildGated), { kind: 'pass' }, buildGated);

    const asked = send(gated, { type: 'message', text: 'why rename it?', at: AT }, buildGated);

    expect(asked).toEqual(gated);
  });

  it.each<{ name: string; interrupt: (task: TaskState) => TaskState }>([
    { name: 'pause', interrupt: task => send(task, { type: 'pause', at: AT }) },
    { name: 'stop', interrupt: task => send(task, { type: 'stop', at: AT }) },
    { name: 'a stopped run', interrupt: task => apply(task, { kind: 'stopped' }) },
    { name: 'an error', interrupt: task => apply(task, { kind: 'error', reason: 'exit 2' }) },
  ])('resume after $name keeps the fix', ({ interrupt }) => {
    const pending = conflictAt('pr');

    const resumed = send(interrupt(pending), { type: 'resume', at: AT });

    expect(resumed).toMatchObject({ stage: 'build', status: 'ready' });
    expect(resumed.conflictFix).toEqual(pending.conflictFix);
  });

  it('a message during the fix keeps it', () => {
    const pending = conflictAt('pr');

    expect(send(pending, { type: 'message', text: 'use v2', at: AT }).conflictFix).toEqual(pending.conflictFix);
  });

  it('resume --from clears the fix', () => {
    const paused = send(conflictAt('pr'), { type: 'pause', at: AT });

    const resumed = send(paused, { type: 'resume', from: 'build', at: AT });

    expect(resumed).toMatchObject({ stage: 'build', status: 'ready' });
    expect(resumed).not.toHaveProperty('conflictFix');
  });
});

describe('the open conflict', () => {
  const LATER = '2026-01-03T00:00:00.000Z';
  const openAtPr = { stage: 'pr', since: FIXTURE_NOW };

  it.each(['pr', 'merge'])('a conflict at %s opens one', stage => {
    expect(conflictAt(stage).openConflict).toEqual({ stage, since: FIXTURE_NOW });
  });

  it('a later conflict keeps the first one', () => {
    const second = applyStageResult({
      task: walkTo('merge', conflictAt('pr')),
      workflow: shipped,
      result: CONFLICT,
      now: LATER,
    });

    expect(second).toMatchObject({ stage: 'build', openConflict: openAtPr });
  });

  it('opens none when no stage from there on waits for conflicts', () => {
    const stages = shipped.stages.map(stage => ({ ...stage, waitForConflicts: undefined }));
    const careless = EngineFixtures.workflow({ ...shipped, stages: JSON.parse(JSON.stringify(stages)) as unknown });

    expect(conflictAt('pr', careless)).not.toHaveProperty('openConflict');
  });

  it('stays with a task that blocks, resumes or resumes from an earlier stage', () => {
    const blocked = apply(EngineFixtures.task({ stage: 'pr', conflictLoops: { pr: 2 } }), CONFLICT);
    const resumed = send(blocked, { type: 'resume', at: AT });
    const restarted = send(blocked, { type: 'resume', from: 'build', at: AT });

    expect(blocked.status).toBe('blocked');
    expect([blocked, resumed, restarted].map(task => task.openConflict)).toEqual([openAtPr, openAtPr, openAtPr]);
  });

  it('stays after a reply at a gate', () => {
    const gated = apply(conflictAt('pr', buildGated), { kind: 'pass' }, buildGated);

    expect(send(gated, { type: 'reply', stage: 'build', text: 'rename it', at: AT }, buildGated).openConflict).toEqual(
      openAtPr
    );
  });

  it.each(['pass', 'skipped'] as const)('closes on a %s of the stage that waits for conflicts', kind => {
    const landing = walkTo('merge', conflictAt('pr'));

    expect(landing.openConflict).toEqual(openAtPr);
    expect(apply(landing, { kind })).not.toHaveProperty('openConflict');
  });

  it.each<InboxEvent>([
    { type: 'pause', at: AT },
    { type: 'stop', at: AT },
    { type: 'cancel', at: AT, source: 'cli' },
  ])('a $type drops heldSince', event => {
    const held = EngineFixtures.task({ stage: 'merge', status: 'awaiting_tasks', heldSince: FIXTURE_NOW });

    expect(send(held, event)).not.toHaveProperty('heldSince');
  });
});
