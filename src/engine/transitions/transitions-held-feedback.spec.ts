import { describe, expect, it } from 'vitest';

import type { StageResult } from '../engine-contracts.js';

import { type InboxEvent, type TaskState } from '../../tasks/task-state.js';
import { EngineFixtures, FIXTURE_NOW } from '../../testing/engine-fixtures.js';
import { undeliveredFeedbackNote } from './held-feedback.js';
import { applyInboxEvent, applyStageResult } from './transitions.js';

const workflow = EngineFixtures.standardWorkflow();
const AT = '2026-01-01T12:00:00.000Z';

const FAIL: Extract<StageResult, { kind: 'fail' }> = {
  kind: 'fail',
  reason: 'gh pr create failed',
  failureContext: 'exit 1: no remote',
};

function stageResult(task: TaskState, result: StageResult): TaskState {
  return applyStageResult({ task, workflow, result, now: FIXTURE_NOW });
}

function inbox(task: TaskState, event: InboxEvent): TaskState {
  return applyInboxEvent({ task, workflow, event, now: FIXTURE_NOW }).task;
}

describe('a command stage with undelivered text', () => {
  it('keeps the held text beside the failure context when it fails', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'pr', pendingFeedback: 'use v2' }), FAIL);

    expect(after).toMatchObject({
      stage: 'build',
      heldFeedback: 'use v2',
      pendingFeedback: FAIL.failureContext,
      lastFailure: { stage: 'pr', context: FAIL.failureContext },
    });
  });

  it('joins earlier held text when it fails', () => {
    const task = EngineFixtures.task({ stage: 'pr', heldFeedback: 'A', pendingFeedback: 'B' });

    const after = stageResult(task, FAIL);

    expect(after.heldFeedback).toBe('A\n\nB');
  });

  it('moves pendingFeedback to heldFeedback when it passes', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'pr', pendingFeedback: 'use v2' }), { kind: 'pass' });

    expect(after).toMatchObject({ stage: 'cleanup', heldFeedback: 'use v2' });
    expect(after).not.toHaveProperty('pendingFeedback');
  });

  it('drops a looped-back failure context when it passes', () => {
    const task = EngineFixtures.task({
      stage: 'pr',
      pendingFeedback: 'ctx',
      lastFailure: { stage: 'cleanup', reason: 'r', context: 'ctx' },
    });

    const after = stageResult(task, { kind: 'pass' });

    expect(after).not.toHaveProperty('heldFeedback');
    expect(after).not.toHaveProperty('pendingFeedback');
  });
});

describe('a persona stage pass', () => {
  it('still drops pendingFeedback', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'build', pendingFeedback: 'fix it' }), { kind: 'pass' });

    expect(after).not.toHaveProperty('heldFeedback');
    expect(after).not.toHaveProperty('pendingFeedback');
  });
});

describe('a task that ends done', () => {
  const NOTE = undeliveredFeedbackNote('use v2');

  it('says so when its last stage passes with pending text', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'cleanup', pendingFeedback: 'use v2' }), { kind: 'pass' });

    expect(after).toMatchObject({ status: 'done', note: NOTE });
  });

  it('says so when its last stage is skipped with held text', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'cleanup', heldFeedback: 'use v2' }), { kind: 'skipped' });

    expect(after).toMatchObject({ status: 'done', note: NOTE });
  });

  it('says so when its last gate is approved with pending text', () => {
    const task = EngineFixtures.task({ stage: 'cleanup', status: 'awaiting_gate', pendingFeedback: 'use v2' });

    const after = inbox(task, { type: 'approve', stage: 'cleanup', at: AT });

    expect(after).toMatchObject({ status: 'done', note: NOTE });
  });

  it('has no note without undelivered text', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'cleanup' }), { kind: 'pass' });

    expect(after.status).toBe('done');
    expect(after.note).toBeUndefined();
  });
});
