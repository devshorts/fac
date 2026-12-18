import { describe, expect, it, onTestFinished } from 'vitest';

import type { ResumeFailure } from '../../runners/runner.js';
import type { TaskState } from '../../tasks/task-state.js';
import type { ScriptedRun } from '../../testing/fake-runner.js';

import { NEW_SESSION_NOTE } from '../../tasks/new-session-note.js';
import { DriverHarness } from '../../testing/driver-harness.js';
import { heldMessagesNote, RESUME_FAILURE_REASONS } from './personas/held-messages.js';

const REPLY = 'split the plan into two phases';
const CHAT = 'why did you crash?';

const PLAN_RUN: ScriptedRun = { turns: [{ text: 'Planned.', files: { 'plan.md': '# Plan' } }] };
const CHAT_ANSWER: ScriptedRun = { turns: [{ text: 'Out of disk.' }] };

const RESUME_FAILURES: readonly ResumeFailure[] = ['session-missing', 'not-started'];

/** A resume that fails; `during` runs while it is failing. */
function failedResume(resumeFailure: ResumeFailure, during?: () => void): ScriptedRun {
  return { resumeFailure, turns: [{ text: '', during }] };
}

/** A resume that fails because the session is gone. */
function missingSession(during?: () => void): ScriptedRun {
  return failedResume('session-missing', during);
}

/** plan (human gate) -> build, with helpers to bring a task to the point where a session is resumed. */
class MissingSessionScenario {
  readonly h = DriverHarness.create({
    workflow: {
      stages: [
        { name: 'plan', description: 'Plan', persona: 'planner', gate: 'human' },
        { name: 'build', description: 'Build', persona: 'builder' },
      ],
    },
    personas: [
      { name: 'planner', description: 'Plans', writes: ['plan.md'], prompt: 'You plan.' },
      { name: 'builder', description: 'Builds', prompt: 'You build.' },
    ],
  });

  readonly taskId = this.h.newTask().id;

  static create(): MissingSessionScenario {
    const scenario = new MissingSessionScenario();

    onTestFinished(() => scenario.h.dispose());

    return scenario;
  }

  drive(...runs: ScriptedRun[]): Promise<TaskState> {
    this.h.runner.enqueue(...runs);

    return this.h.drive(this.taskId);
  }

  halt(type: 'pause' | 'stop'): void {
    this.h.append(this.taskId, { type, at: this.h.at() });
  }

  message(text: string): void {
    this.h.append(this.taskId, { type: 'message', text, at: this.h.at() });
  }

  /** Drives the task to the plan gate and replies there. */
  async replied(): Promise<void> {
    await this.drive(PLAN_RUN);
    this.h.app.reply(this.taskId, REPLY, 'cli');
  }

  request(index: number) {
    return this.h.runner.runs[index]?.request;
  }

  /** Rests the task at plan with a session, the given status and feedback already held. */
  async resting(status: TaskState['status']): Promise<TaskState> {
    await this.drive({ turns: [{ text: 'crash' }], exitCode: 2 });
    this.h.store.save({ ...this.h.task(this.taskId), status, pendingFeedback: 'earlier' });

    return this.h.task(this.taskId);
  }
}

describe('TaskDriver reply to a missing session', () => {
  it('runs the stage in a new session with the reply and resumes that session next', async () => {
    const s = MissingSessionScenario.create();
    const statuses: string[] = [];
    await s.replied();

    const recordStatus = () => {
      statuses.push(s.h.task(s.taskId).status);
    };

    const gated = await s.drive(missingSession(recordStatus), {
      turns: [{ text: 'Revised.', files: { 'plan.md': '# Plan v2' }, during: recordStatus }],
    });

    expect(gated).toMatchObject({ stage: 'plan', status: 'awaiting_gate' });
    expect(gated.pendingFeedback).toBeUndefined();
    expect(statuses).toEqual(['running', 'running']);
    expect(s.request(1)?.resumeSessionId).toBe('fake-session-1');
    expect(s.request(2)?.resumeSessionId).toBeUndefined();
    expect(s.request(2)?.firstMessage).toContain(REPLY);

    expect(gated.runs.map(run => [run.persona, run.sessionId, run.exitCode, run.note])).toEqual([
      ['planner', 'fake-session-1', 0, undefined],
      ['planner', 'fake-session-1', 1, undefined],
      ['planner', 'fake-session-2', 0, NEW_SESSION_NOTE],
    ]);

    s.h.app.reply(s.taskId, 'and a third phase', 'cli');
    await s.drive(PLAN_RUN);

    expect(s.request(3)?.resumeSessionId).toBe('fake-session-2');
  });

  it("keeps the runner's note after the new-session note", async () => {
    const s = MissingSessionScenario.create();
    await s.replied();

    const gated = await s.drive(missingSession(), { ...PLAN_RUN, note: 'ended by fac' });

    expect(gated.runs.at(-1)?.note).toBe(`${NEW_SESSION_NOTE}\nended by fac`);
  });

  it('fails the task when the new session fails, without a third run', async () => {
    const s = MissingSessionScenario.create();
    await s.replied();

    const failed = await s.drive(missingSession(), { turns: [{ text: 'crash' }], exitCode: 2 });

    expect(failed).toMatchObject({ status: 'failed', note: 'planner exited with code 2' });
    expect(failed.runs).toHaveLength(3);
  });

  it('delivers a message sent during the failing attempt to the new session', async () => {
    const s = MissingSessionScenario.create();
    await s.replied();

    const sendMessage = () => {
      s.message('also do X');
    };

    const gated = await s.drive(missingSession(sendMessage), PLAN_RUN);

    expect(gated.status).toBe('awaiting_gate');
    expect(s.h.runner.runs[2]?.messages).toEqual([['also do X']]);
  });

  it('gives the new session both a reply and a message that were read together', async () => {
    const s = MissingSessionScenario.create();
    await s.replied();
    s.message('also do X');

    const gated = await s.drive(missingSession(), missingSession(), PLAN_RUN);

    expect(gated.status).toBe('awaiting_gate');
    expect(s.request(3)?.resumeSessionId).toBeUndefined();
    expect(s.request(3)?.firstMessage).toContain(`${REPLY}\n\nalso do X`);
  });

  it.each(['pause', 'stop'] as const)('parks the task on a %s during the failing attempt', async type => {
    const s = MissingSessionScenario.create();
    await s.replied();

    const halt = () => {
      s.halt(type);
    };

    const parked = await s.drive(missingSession(halt));

    expect(parked).toMatchObject({ status: 'paused', stage: 'plan', pendingFeedback: REPLY });
    expect(parked.runs).toHaveLength(2);
  });
});

describe('TaskDriver reply to a session that does not start', () => {
  it('fails a reply whose resume does not start, without a new session', async () => {
    const s = MissingSessionScenario.create();
    await s.replied();

    const failed = await s.drive(failedResume('not-started'));

    expect(failed).toMatchObject({ status: 'failed', stage: 'plan', pendingFeedback: REPLY });
    expect(failed.runs).toHaveLength(2);
  });
});

describe.each(RESUME_FAILURES)('TaskDriver chat with a failed resume: %s', resumeFailure => {
  it.each(['paused', 'blocked', 'failed'] as const)('holds the message of a %s task', async status => {
    const s = MissingSessionScenario.create();
    const before = await s.resting(status);

    s.h.app.say(s.taskId, CHAT);
    const after = await s.drive(failedResume(resumeFailure));

    expect(after).toMatchObject({ status, stage: 'plan', pendingFeedback: `earlier\n\n${CHAT}` });

    expect(after.note).toBe(
      `${before.note}\n${heldMessagesNote({ stage: 'plan', deliveryFailure: RESUME_FAILURE_REASONS[resumeFailure] })}`
    );

    expect(after.runs).toHaveLength(2);
  });

  it('holds messages sent during the failing attempt after the first one', async () => {
    const s = MissingSessionScenario.create();
    await s.resting('failed');

    const sendMessage = () => {
      s.message('and Y');
    };

    s.h.app.say(s.taskId, CHAT);
    const after = await s.drive(failedResume(resumeFailure, sendMessage));

    expect(after.pendingFeedback).toBe(`earlier\n\n${CHAT}\n\nand Y`);
    expect(after.runs).toHaveLength(2);
  });

  it.each(['pause', 'stop'] as const)('holds later messages when a %s arrives during the failed chat', async type => {
    const s = MissingSessionScenario.create();
    await s.resting('failed');
    s.h.app.say(s.taskId, CHAT);

    const after = await s.drive(
      failedResume(resumeFailure, () => {
        s.halt(type);
        s.message('and Y');
      }),
      CHAT_ANSWER
    );

    expect(after.pendingFeedback).toBe(`earlier\n\n${CHAT}\n\nand Y`);
    expect(after.runs).toHaveLength(2);
  });

  it('delivers the held message to the new session that resume starts', async () => {
    const s = MissingSessionScenario.create();
    await s.resting('failed');
    s.h.app.say(s.taskId, CHAT);
    await s.drive(failedResume(resumeFailure));

    s.h.app.resume(s.taskId);
    const gated = await s.drive(PLAN_RUN);

    expect(gated.status).toBe('awaiting_gate');
    expect(s.request(2)?.resumeSessionId).toBeUndefined();
    expect(s.request(2)?.firstMessage).toContain(CHAT);
  });
});

describe('TaskDriver chat with a saved session', () => {
  it('holds only the later message when a pause arrives during a successful chat', async () => {
    const s = MissingSessionScenario.create();
    await s.resting('failed');
    s.h.app.say(s.taskId, CHAT);

    const pause = () => {
      s.halt('pause');
      s.message('and Y');
    };

    const after = await s.drive({ turns: [{ text: 'Done.', during: pause }] }, CHAT_ANSWER);

    expect(after.pendingFeedback).toBe('earlier\n\nand Y');
    expect(after.runs).toHaveLength(2);
  });

  it('records no note for a chat whose session exists', async () => {
    const s = MissingSessionScenario.create();
    const before = await s.resting('failed');

    s.h.app.say(s.taskId, CHAT);
    const after = await s.drive(CHAT_ANSWER);

    expect(after).toMatchObject({ note: before.note, pendingFeedback: 'earlier' });
  });
});
