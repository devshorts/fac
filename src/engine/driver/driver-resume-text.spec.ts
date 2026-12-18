import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { ScriptedRun } from '../../testing/fake-runner.js';
import type { WorkflowInput } from '../../testing/temp-repo.js';

import { DriverHarness } from '../../testing/driver-harness.js';
import { sendPrompt } from '../../tui/prompt-route.js';

const TEXT = 'Use the old API.';
const BUILD = { name: 'build', description: 'Build', persona: 'builder' };
const POLISH = { name: 'polish', description: 'Polish', persona: 'builder' };
const DONE: ScriptedRun = { turns: [{ text: 'Done.' }] };

const BLOCKS_ONCE = 'if [ -f ../blocked ]; then exit 0; fi; touch ../blocked; echo "BLOCKED: no token"; exit 1';

const BLOCKS_THEN_FAILS_ONCE = [
  'if [ -f ../failed ]; then exit 0; fi',
  'if [ -f ../blocked ]; then touch ../failed; echo "two tests failed"; exit 1; fi',
  'touch ../blocked; echo "BLOCKED: no token"; exit 1',
].join('; ');

function harness(workflow: WorkflowInput): DriverHarness {
  const h = DriverHarness.create({
    workflow,
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });

  onTestFinished(() => h.dispose());

  return h;
}

function sendAndResume(h: DriverHarness, taskId: string): void {
  sendPrompt(h.app, { taskId, route: 'say-then-resume', text: TEXT });
}

describe('a resume with text', () => {
  it('gives the text to the next run of a paused persona stage', async () => {
    const h = harness({ stages: [BUILD] });
    const { id } = h.newTask();

    const pauseMidRun = () => {
      h.append(id, { type: 'pause', at: h.at() });
    };

    h.runner.enqueue({ turns: [{ text: 'Working.', during: pauseMidRun }] }, DONE);
    expect(await h.drive(id)).toMatchObject({ status: 'paused', stage: 'build' });

    sendAndResume(h, id);
    const done = await h.drive(id);

    expect(done.status).toBe('done');
    expect(done.heldFeedback).toBeUndefined();
    expect(h.runner.runs).toHaveLength(2);
    expect(h.runner.runs[1]?.request.resumeSessionId).toBeUndefined();
    expect(h.runner.runs[1]?.request.firstMessage).toContain(TEXT);
  });

  it('keeps the text over a command stage that passes', async () => {
    const check = { name: 'check', description: 'Check', run: BLOCKS_ONCE };
    const h = harness({ stages: [check, POLISH] });
    const { id } = h.newTask();
    h.runner.enqueue(DONE);
    expect(await h.drive(id)).toMatchObject({ status: 'blocked', stage: 'check' });

    sendAndResume(h, id);
    const done = await h.drive(id);

    expect(done.status).toBe('done');
    expect(done.heldFeedback).toBeUndefined();
    expect(h.runner.runs.map(run => run.request.firstMessage)).toEqual([expect.stringContaining(TEXT)]);
  });

  it('adds the text to the report of a command stage that fails back', async () => {
    const check = { name: 'check', description: 'Check', run: BLOCKS_THEN_FAILS_ONCE, onFail: 'build' };
    const h = harness({ stages: [BUILD, check] });
    const { id } = h.newTask();
    h.runner.enqueue(DONE, DONE);
    expect(await h.drive(id)).toMatchObject({ status: 'blocked', stage: 'check' });

    sendAndResume(h, id);
    const done = await h.drive(id);

    expect(done.status).toBe('done');
    expect(h.runner.runs).toHaveLength(2);
    expect(h.runner.runs[1]?.request.firstMessage).toContain('two tests failed');
    expect(h.runner.runs[1]?.request.firstMessage).toContain(TEXT);
  });

  it('keeps the text when setup was interrupted', async () => {
    const h = harness({ setup: 'if [ ! -f ../began ]; then touch ../began; sleep 60; fi', stages: [BUILD] });
    const { id } = h.newTask();
    h.runner.enqueue(DONE);
    const driver = h.driver();
    const driving = h.drive(id, driver);
    const began = path.join(h.worktreePath(h.task(id)), '..', 'began');
    await expect.poll(() => fs.existsSync(began)).toBe(true);
    await driver.interrupt();
    await driving;
    expect(h.task(id)).toMatchObject({ status: 'paused', setupDone: false });

    sendAndResume(h, id);
    const done = await h.drive(id);

    expect(done.status).toBe('done');
    expect(h.runner.runs.map(run => run.request.firstMessage)).toEqual([expect.stringContaining(TEXT)]);
  });
});
