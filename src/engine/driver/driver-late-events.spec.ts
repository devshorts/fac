import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { InboxEvent } from '../../tasks/task-state.js';
import type { ScriptedRun } from '../../testing/fake-runner.js';
import type { PersonaInput, WorkflowInput } from '../../testing/temp-repo.js';

import { writeBriefChat } from '../../tasks/brief-chat.js';
import { BriefFixture } from '../../testing/brief-fixture.js';
import { DriverHarness } from '../../testing/driver-harness.js';
import { heldMessagesNote, RESUME_FAILURE_REASONS } from './personas/held-messages.js';

const PERSONAS: PersonaInput[] = [{ name: 'builder', description: 'Builds', prompt: 'You build.' }];

const buildStage = { name: 'build', description: 'Build', persona: 'builder' };
const polishStage = { name: 'polish', description: 'Polish', persona: 'builder' };
const doneRun = { turns: [{ text: 'Done.' }] };

type LateEvent = InboxEvent extends infer E ? (E extends InboxEvent ? Omit<E, 'at'> : never) : never;

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

function harness(workflow: WorkflowInput): DriverHarness {
  const created = DriverHarness.create({ workflow, personas: PERSONAS });
  harnesses.push(created);

  return created;
}

/** A run that ends well; the event arrives after the runner's last poll of the channel. */
function doneBeforeEvent(h: DriverHarness, taskId: string, event: LateEvent): ScriptedRun {
  return {
    ...doneRun,
    after: () => {
      h.append(taskId, { ...event, at: h.at() });
    },
  };
}

/** A run that rejects with "runner crashed", after running `during`. */
function crashedRun(during?: () => void): ScriptedRun {
  const crash = () => {
    during?.();
    throw new Error('runner crashed');
  };

  return { turns: [{ text: 'Never sent.', during: crash }] };
}

function inboxLine(text: string): string {
  return JSON.stringify({ type: 'message', text, at: '2026-01-01T00:00:00.000Z' });
}

describe('TaskDriver control events after the last poll', () => {
  it.each([
    ['stop', 'stopped by user'],
    ['pause', 'paused by user'],
  ] as const)('parks the task at the unadvanced stage on a late %s', async (type, note) => {
    const h = harness({ stages: [buildStage, polishStage] });
    const task = h.newTask();
    h.runner.enqueue(doneBeforeEvent(h, task.id, { type }), doneRun);

    const parked = await h.drive(task.id);

    expect(parked).toMatchObject({ status: 'paused', stage: 'build', note });
    expect(parked.runs.map(run => run.stage)).toEqual(['build']);
  });
});

describe('TaskDriver cancel events', () => {
  it('cancels, not pauses, when a cancel arrives mid-run', async () => {
    const h = harness({ stages: [buildStage, polishStage] });
    const task = h.newTask();

    h.runner.enqueue({
      turns: [
        {
          text: 'Working.',
          during: () => {
            h.append(task.id, { type: 'cancel', source: 'cli', at: h.at() });
          },
        },
      ],
    });

    const rested = await h.drive(task.id);

    expect(rested).toMatchObject({ status: 'cancelled', stage: 'build', note: 'cancelled by cli' });
    expect(rested.inboxCursor).toBe(1);
  });

  it('cancels at the unadvanced stage when a cancel arrives after the last poll', async () => {
    const h = harness({ stages: [buildStage, polishStage] });
    const task = h.newTask();
    h.runner.enqueue(doneBeforeEvent(h, task.id, { type: 'cancel', source: 'tui', reason: 'dup' }), doneRun);

    const rested = await h.drive(task.id);

    expect(rested).toMatchObject({ status: 'cancelled', stage: 'build', note: 'cancelled by tui: dup' });
    expect(rested.runs.map(run => run.stage)).toEqual(['build']);
  });
});

describe('TaskDriver messages after the last poll', () => {
  it('resumes the session that just ran with a late message before advancing', async () => {
    const h = harness({ stages: [buildStage, polishStage] });
    const task = h.newTask();

    h.runner.enqueue(
      { ...doneBeforeEvent(h, task.id, { type: 'message', text: 'also do X' }), sessionCostUsd: 0.53 },
      { turns: [{ text: 'Did X too.' }], sessionCostUsd: 0.71 },
      doneRun
    );

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');

    expect(h.runner.runs[1]?.request).toMatchObject({
      firstMessage: 'also do X',
      resumeSessionId: h.runner.runs[0]?.sessionId,
    });

    expect(done.runs.map(run => [run.stage, run.sessionId])).toEqual([
      ['build', 'fake-session-1'],
      ['build', 'fake-session-1'],
      ['polish', 'fake-session-2'],
    ]);

    expect(done.runs[0]?.costUsd).toBe(0.53);
    expect(done.runs[1]?.costUsd).toBeCloseTo(0.18);
  });

  it('keeps the late message when interrupted during delivery', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    const driver = h.driver();

    h.runner.enqueue(doneBeforeEvent(h, task.id, { type: 'message', text: 'also do X' }), {
      turns: [{ text: '', during: () => driver.interrupt() }],
    });

    await h.drive(task.id, driver);

    expect(h.task(task.id)).toMatchObject({ status: 'paused', pendingFeedback: 'also do X' });
  });

  it.each(['pause', 'stop', 'interrupt'] as const)('keeps a late message on %s during a usage wait', async action => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    const driver = h.driver();

    h.runner.enqueue({
      ...doneRun,
      after: () => {
        fs.writeFileSync(h.repo.paths.usageResetFile('claude'), String(h.env.now().getTime() + 10000));
        h.append(task.id, { type: 'message', text: 'also do X', at: h.at() });
      },
    });

    const driving = h.drive(task.id, driver);

    await vi.waitFor(() => {
      expect(h.task(task.id).runs.at(-1)?.note).toContain('usage limit reached');
    });

    if (action === 'interrupt') {
      await driver.interrupt();
    } else {
      h.append(task.id, { type: action, at: h.at() });
    }
    await driving;

    expect(h.task(task.id)).toMatchObject({ status: 'paused', pendingFeedback: 'also do X' });
    expect(h.runner.runs).toHaveLength(1);
  });

  it('keeps a late message as feedback with a note when its delivery fails', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    h.runner.enqueue(doneBeforeEvent(h, task.id, { type: 'message', text: 'also do X' }), crashedRun());

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', pendingFeedback: 'also do X' });
    expect(done.note).toBe(heldMessagesNote({ stage: 'build', deliveryFailure: 'runner crashed' }));
  });

  it.each(['session-missing', 'not-started'] as const)(
    'keeps a late message as feedback with a note when its resume fails: %s',
    async resumeFailure => {
      const h = harness({ stages: [buildStage] });
      const task = h.newTask();

      h.runner.enqueue(doneBeforeEvent(h, task.id, { type: 'message', text: 'also do X' }), {
        turns: [],
        resumeFailure,
      });

      const done = await h.drive(task.id);

      expect(done).toMatchObject({ status: 'done', pendingFeedback: 'also do X' });

      expect(done.note).toBe(
        heldMessagesNote({ stage: 'build', deliveryFailure: RESUME_FAILURE_REASONS[resumeFailure] })
      );
    }
  );

  it('includes messages still queued when a late delivery fails', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();

    const sayMore = () => {
      h.append(task.id, { type: 'message', text: 'and Y', at: h.at() });
    };

    h.runner.enqueue(doneBeforeEvent(h, task.id, { type: 'message', text: 'also do X' }), crashedRun(sayMore));

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', pendingFeedback: 'also do X\n\nand Y' });
  });

  it("hands an undelivered late message to the next stage's agent", async () => {
    const h = harness({ stages: [buildStage, polishStage] });
    const task = h.newTask();
    h.runner.enqueue(doneBeforeEvent(h, task.id, { type: 'message', text: 'also do X' }), crashedRun(), doneRun);

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(h.runner.runs.at(-1)?.request.firstMessage).toContain('also do X');
  });

  it('carries a message sent during a command stage to the next persona run', async () => {
    const h = harness({
      stages: [
        {
          name: 'lint',
          description: 'Lint',
          run: `echo '${inboxLine('use port 8080')}' >> "$FAC_TASK_DIR/inbox.jsonl"`,
        },
        buildStage,
      ],
    });

    const task = h.newTask();
    h.runner.enqueue(doneRun);

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(h.runner.runs[0]?.request.firstMessage).toContain('use port 8080');
  });

  it('keeps a message sent during the last command stage as feedback with a note', async () => {
    const h = harness({
      stages: [
        {
          name: 'lint',
          description: 'Lint',
          run: `echo '${inboxLine('use port 8080')}' >> "$FAC_TASK_DIR/inbox.jsonl"`,
        },
      ],
    });

    const task = h.newTask();

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', pendingFeedback: 'use port 8080' });
    expect(done.note).toContain('lint');
  });
});

describe('TaskDriver and messages the brief agent handled', () => {
  it('starts the first stage in a fresh session, not that of the brief agent', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.runner.enqueue(BriefFixture.answer('Added SSO.'), doneRun);

    await f.talk(task.id, 'Support SSO too.');
    const done = await f.h.drive(task.id);

    const [briefRun, stageRun] = f.h.runner.runs;
    expect(done.status).toBe('done');
    expect(stageRun?.request.firstMessage).toContain('- Stage: sketch');
    expect(stageRun?.request.resumeSessionId).toBeUndefined();
    expect(stageRun?.sessionId).not.toBe(briefRun?.sessionId);
  });

  it('does not deliver handled messages to the first stage', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.append(task.id, { type: 'message', text: 'Support SSO too.', at: f.h.at() });
    writeBriefChat(f.h.store, task.id, { handledCursor: 1, readCursor: 1, runs: [] });
    f.h.runner.enqueue(doneRun);

    const done = await f.h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', inboxCursor: 1 });
    expect(done.note).toBeUndefined();
    expect(f.h.runner.runs).toHaveLength(1);
    expect(f.h.runner.runs[0]?.request.firstMessage).not.toContain('Support SSO too.');
  });

  it('delivers a message the brief agent failed to handle', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.append(task.id, { type: 'message', text: 'Support SSO too.', at: f.h.at() });
    f.h.append(task.id, { type: 'message', text: 'Use port 8080.', at: f.h.at() });
    writeBriefChat(f.h.store, task.id, { handledCursor: 1, readCursor: 2, runs: [], error: 'crashed' });
    f.h.runner.enqueue(doneRun);

    await f.h.drive(task.id);

    expect(f.h.runner.runs[0]?.request.firstMessage).toContain('Use port 8080.');
    expect(f.h.runner.runs[0]?.request.firstMessage).not.toContain('Support SSO too.');
  });

  it('applies the other events between handled messages', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.append(task.id, { type: 'pause', at: f.h.at() });
    f.h.append(task.id, { type: 'message', text: 'Support SSO too.', at: f.h.at() });
    writeBriefChat(f.h.store, task.id, { handledCursor: 2, readCursor: 2, runs: [] });

    const rested = await f.h.drive(task.id);

    expect(rested).toMatchObject({ status: 'paused', inboxCursor: 2 });
    expect(rested.pendingFeedback).toBeUndefined();
  });
});

describe('TaskDriver inbox draining', () => {
  it('holds a message for the first agent run when the stage has no session yet', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    h.runner.enqueue(doneRun);
    h.append(task.id, { type: 'message', text: 'use port 8080', at: h.at() });

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(h.runner.runs[0]?.request.firstMessage).toContain('use port 8080');
  });

  it('records a failed chat as a note instead of crashing the driver', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'crash' }], exitCode: 2 });
    await h.drive(task.id);

    h.app.say(task.id, 'why did you crash?');
    const after = await h.drive(task.id);

    expect(after).toMatchObject({ status: 'failed', inboxCursor: 1 });
    expect(after.note).toContain('builder exited with code 2');
    expect(after.note).toContain('no scripted run left');
  });

  it('leaves inbox events after the one being applied unread when interrupted', async () => {
    const h = harness({ stages: [buildStage] });
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'crash' }], exitCode: 2 });
    await h.drive(task.id);
    h.app.say(task.id, 'first');
    h.app.say(task.id, 'second');
    const driver = h.driver();
    let interrupted: Promise<void> | undefined;
    h.runner.enqueue({ turns: [{ text: 'Answer.', during: () => void (interrupted = driver.interrupt()) }] });

    await h.drive(task.id, driver);
    await interrupted;

    expect(h.task(task.id).inboxCursor).toBe(1);
  });
});
