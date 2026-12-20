import { describe, expect, it } from 'vitest';

import type { Workflow } from '../../config/schema.js';
import type { StageResult } from '../engine-contracts.js';

import { type InboxEvent, type TaskState } from '../../tasks/task-state.js';
import { EngineFixtures, FIXTURE_NOW } from '../../testing/engine-fixtures.js';
import { deliverHeldFeedback, runFeedback, undeliveredFeedbackNote } from './held-feedback.js';
import { applyInboxEvent, applyStageResult } from './transitions.js';

const workflow = EngineFixtures.standardWorkflow();
const AT = '2026-01-01T12:00:00.000Z';

const FAIL: Extract<StageResult, { kind: 'fail' }> = {
  kind: 'fail',
  reason: 'gh pr create failed',
  failureContext: 'exit 1: no remote',
};

/** build (persona) -> lint (cmd) -> check (cmd, human gate, onFail lint) -> docs (persona) -> cleanup */
const commandLoop = EngineFixtures.workflow({
  stages: [
    { name: 'build', description: 'Build', persona: 'builder' },
    { name: 'lint', description: 'Lint', run: 'pnpm lint' },
    { name: 'check', description: 'Check', run: 'pnpm test', onFail: 'lint', gate: 'human' },
    { name: 'docs', description: 'Docs', persona: 'writer' },
    { name: 'cleanup', description: 'Clean up', action: 'cleanup' },
  ],
});

function stageResult(task: TaskState, result: StageResult, flow: Workflow = workflow): TaskState {
  return applyStageResult({ task, workflow: flow, result, now: FIXTURE_NOW });
}

function inbox(task: TaskState, event: InboxEvent, flow: Workflow = workflow): TaskState {
  return applyInboxEvent({ task, workflow: flow, event, now: FIXTURE_NOW }).task;
}

describe('a command stage with undelivered text', () => {
  it('keeps the held text beside the failure context when it fails', () => {
    const after = stageResult(EngineFixtures.task({ stage: 'pr', pendingFeedback: 'use v2' }), FAIL);

    expect(after).toMatchObject({
      stage: 'build',
      heldFeedback: 'use v2',
      failureFeedback: FAIL.failureContext,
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
      failureFeedback: 'ctx',
      lastFailure: { stage: 'cleanup', reason: 'r', context: 'ctx' },
    });

    const after = stageResult(task, { kind: 'pass' });

    expect(after).not.toHaveProperty('heldFeedback');
    expect(after).not.toHaveProperty('failureFeedback');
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

describe('failure text at a command stage', () => {
  const PASS: StageResult = { kind: 'pass' };

  it('is not noted when resume --from a blocked command stage ends done', () => {
    const task = EngineFixtures.task({
      stage: 'cleanup',
      status: 'blocked',
      lastFailure: { stage: 'cleanup', reason: 'r', context: 'ctx' },
    });

    const resumed = inbox(task, { type: 'resume', from: 'cleanup', at: AT });
    const after = stageResult({ ...resumed, status: 'running' }, PASS);

    expect(after.status).toBe('done');
    expect(after.note).toBeUndefined();
    expect(after).not.toHaveProperty('heldFeedback');
  });

  it('is not held when a looped-back command stage blocks, resumes and passes', () => {
    const task = EngineFixtures.task({ stage: 'check', status: 'running' });

    const looped = stageResult(task, { kind: 'fail', reason: 'tests', failureContext: 'old' }, commandLoop);

    const blocked = stageResult(
      { ...looped, status: 'running' },
      { kind: 'fail', reason: 'lint', failureContext: 'new' },
      commandLoop
    );

    const resumed = inbox(blocked, { type: 'resume', at: AT }, commandLoop);
    const after = stageResult({ ...resumed, status: 'running' }, PASS, commandLoop);

    expect(blocked).toMatchObject({ stage: 'lint', status: 'blocked' });
    expect(after.stage).toBe('check');
    expect(after).not.toHaveProperty('heldFeedback');
    expect(after).not.toHaveProperty('pendingFeedback');
  });

  it('is not handed to the next persona stage after resume --from a command stage', () => {
    const task = EngineFixtures.task({
      stage: 'lint',
      status: 'blocked',
      lastFailure: { stage: 'lint', reason: 'r', context: 'ctx' },
    });

    const resumed = inbox(task, { type: 'resume', from: 'lint', at: AT }, commandLoop);
    const linted = stageResult({ ...resumed, status: 'running' }, PASS, commandLoop);
    const checked = stageResult({ ...linted, status: 'running' }, PASS, commandLoop);
    const after = inbox(checked, { type: 'approve', stage: 'check', at: AT }, commandLoop);

    expect(after.stage).toBe('docs');
    expect(after).not.toHaveProperty('heldFeedback');
    expect(runFeedback(after)).toBeUndefined();
  });

  it('is handed to a persona stage resumed from', () => {
    const task = EngineFixtures.task({
      stage: 'build',
      status: 'blocked',
      lastFailure: { stage: 'build', reason: 'r', context: 'ctx' },
    });

    const after = inbox(task, { type: 'resume', from: 'build', at: AT }, commandLoop);

    expect(runFeedback(after)).toBe('The "build" stage failed: r\n\nctx');
  });
});

describe("a person's reply at a command stage gate", () => {
  it('is held past the gate and delivered to the next persona run', () => {
    const task = EngineFixtures.task({ stage: 'check', status: 'awaiting_gate' });

    const replied = inbox(task, { type: 'reply', stage: 'check', text: 'use v2', at: AT }, commandLoop);
    const passed = stageResult({ ...replied, status: 'running' }, { kind: 'pass' }, commandLoop);
    const after = inbox(passed, { type: 'approve', stage: 'check', at: AT }, commandLoop);

    expect(passed.status).toBe('awaiting_gate');
    expect(after).toMatchObject({ stage: 'docs', heldFeedback: 'use v2' });
    expect(deliverHeldFeedback(after).pendingFeedback).toBe('use v2');
  });
});
