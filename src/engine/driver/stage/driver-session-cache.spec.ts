import { describe, expect, it, onTestFinished } from 'vitest';

import type { RuntimeEnv } from '../../../env/runtime-env.js';
import type { TaskState } from '../../../tasks/task-state.js';

import { COLD_SESSION_NOTE, NEW_SESSION_NOTE } from '../../../tasks/new-session-note.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { WARM_SESSION_MAX_AGE_MS } from './stage-session.js';

/** RuntimeEnv with a manually controlled clock and predictable ids. */
class SteppingClockEnv implements RuntimeEnv {
  private currentMs: number;
  private issued = 0;

  constructor(startIso = '2026-06-01T12:00:00.000Z') {
    this.currentMs = Date.parse(startIso);
  }

  advance(ms: number): void {
    this.currentMs += ms;
  }

  now(): Date {
    return new Date(this.currentMs);
  }

  uuid(): string {
    this.issued += 1;

    return `id-${this.issued}`;
  }
}

describe('warm vs cold session resumes on gate replies', () => {
  function planHarness(clock: SteppingClockEnv): DriverHarness {
    const h = DriverHarness.create({
      env: clock,
      workflow: { stages: [{ name: 'plan', description: 'Plan', persona: 'planner', gate: 'human' }] },
      personas: [{ name: 'planner', description: 'Plans', prompt: 'You plan.', writes: ['plan.md'] }],
    });

    onTestFinished(() => h.dispose());

    return h;
  }

  it('resumes a warm session with a compact message instead of repeating the full prompt', async () => {
    const clock = new SteppingClockEnv();
    const h = planHarness(clock);
    const task = h.newTask();

    h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': '# Draft' } }] });
    await h.drive(task.id);

    clock.advance(60_000);
    h.app.reply(task.id, 'Keep it short.', 'cli');
    h.runner.enqueue({ turns: [{ text: 'Revised.', files: { 'plan.md': '# Short' } }] });
    const gated = await h.drive(task.id);

    expect(gated.status).toBe('awaiting_gate');
    const [first, revision] = h.runner.runs;
    expect(first?.request.firstMessage).toContain('interface GateQuestions');
    expect(revision?.request.resumeSessionId).toBe(first?.sessionId);
    expect(revision?.request.firstMessage).toContain('Keep it short.');
    expect(revision?.request.firstMessage).not.toContain('interface GateQuestions');
    expect(revision?.request.firstMessage).not.toContain('## Task');
    expect(revision?.request.firstMessage).not.toContain('## Environment');
    expect(gated.runs[1]?.note).toBeUndefined();
  });

  it('falls back to the full prompt when resuming a warm session whose session id is missing', async () => {
    const clock = new SteppingClockEnv();
    const h = planHarness(clock);
    const task = h.newTask();

    h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': '# Draft' } }] });
    await h.drive(task.id);

    h.app.reply(task.id, 'Keep it short.', 'cli');

    h.runner.enqueue(
      { resumeFailure: 'session-missing', turns: [{ text: '' }] },
      { turns: [{ text: 'Revised.', files: { 'plan.md': '# Short' } }] }
    );

    const gated = await h.drive(task.id);

    expect(gated.status).toBe('awaiting_gate');
    const [, failedResume, freshFallback] = h.runner.runs;
    expect(failedResume?.request.resumeSessionId).toBe('fake-session-1');
    expect(failedResume?.request.firstMessage).not.toContain('## Task');
    expect(freshFallback?.request.resumeSessionId).toBeUndefined();
    expect(freshFallback?.request.firstMessage).toContain('## Task');
    expect(freshFallback?.request.firstMessage).toContain('interface GateQuestions');
    expect(freshFallback?.request.firstMessage).toContain('Keep it short.');
    expect(gated.runs.at(-1)?.note).toBe(NEW_SESSION_NOTE);
  });

  it('starts a fresh session with the full prompt when the previous session cache expired', async () => {
    const clock = new SteppingClockEnv();
    const h = planHarness(clock);
    const task = h.newTask();

    h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': '# Draft' } }] });
    await h.drive(task.id);

    clock.advance(WARM_SESSION_MAX_AGE_MS + 1_000);
    h.app.reply(task.id, 'Split into two steps.', 'cli');
    h.runner.enqueue({ turns: [{ text: 'Revised.', files: { 'plan.md': '# Two steps' } }] });
    const gated = await h.drive(task.id);

    expect(gated.status).toBe('awaiting_gate');
    const revision = h.runner.runs[1]?.request;
    expect(revision?.resumeSessionId).toBeUndefined();
    expect(revision?.firstMessage).toContain('## Task');
    expect(revision?.firstMessage).toContain('interface GateQuestions');
    expect(revision?.firstMessage).toContain('Split into two steps.');
    expect(gated.runs[1]?.note).toBe(COLD_SESSION_NOTE);
  });

  it('resumes a cold stage session after a recent gate chat warmed it', async () => {
    const clock = new SteppingClockEnv();
    const h = planHarness(clock);
    const task = h.newTask();

    h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': '# Draft' } }] });
    await h.drive(task.id);

    clock.advance(WARM_SESSION_MAX_AGE_MS + 60_000);
    h.app.say(task.id, 'Why step 2?');
    h.runner.enqueue({ turns: [{ text: 'Because of the schema.' }] });
    await h.drive(task.id);

    clock.advance(30_000);
    h.app.reply(task.id, 'Drop step 2.', 'cli');
    h.runner.enqueue({ turns: [{ text: 'Dropped.', files: { 'plan.md': '# One step' } }] });
    const gated = await h.drive(task.id);

    expect(gated.status).toBe('awaiting_gate');
    const revision = h.runner.runs[2]?.request;
    expect(revision?.resumeSessionId).toBe(h.runner.runs[0]?.sessionId);
    expect(revision?.firstMessage).toContain('Drop step 2.');
    expect(revision?.firstMessage).not.toContain('## Task');
  });

  it('starts fresh sessions on a multi-persona stage when the round cache expired', async () => {
    const clock = new SteppingClockEnv();

    const h = DriverHarness.create({
      env: clock,
      workflow: {
        stages: [
          {
            name: 'check',
            description: 'Check',
            gate: 'human',
            personas: [{ persona: 'alpha' }, { persona: 'beta' }],
          },
        ],
      },
      personas: [
        { name: 'alpha', description: 'Alpha', prompt: 'You are alpha.', writes: ['alpha.md'] },
        { name: 'beta', description: 'Beta', prompt: 'You are beta.', writes: ['beta.md'] },
      ],
    });

    onTestFinished(() => h.dispose());

    const task = h.newTask();

    h.runner.enqueue(
      { turns: [{ text: 'A1.', files: { 'alpha.md': 'a1' } }] },
      { turns: [{ text: 'B1.', files: { 'beta.md': 'b1' } }] }
    );

    await h.drive(task.id);

    clock.advance(WARM_SESSION_MAX_AGE_MS + 1_000);
    h.app.reply(task.id, 'Tighten both.', 'cli');

    h.runner.enqueue(
      { turns: [{ text: 'A2.', files: { 'alpha.md': 'a2' } }] },
      { turns: [{ text: 'B2.', files: { 'beta.md': 'b2' } }] }
    );

    const gated = await h.drive(task.id);

    expect(gated.status).toBe('awaiting_gate');
    const secondRound = h.runner.runs.slice(2);
    expect(secondRound.map(run => run.request.resumeSessionId)).toEqual([undefined, undefined]);
    expect(secondRound.every(run => run.request.firstMessage.includes('## Task'))).toBe(true);
    expect(gated.runs.slice(2).map(run => run.note)).toEqual([COLD_SESSION_NOTE, COLD_SESSION_NOTE]);
  });
});

describe('incremental review diff via FAC_PREV_HEAD', () => {
  function reviewHarness(): DriverHarness {
    const h = DriverHarness.create({
      workflow: {
        stages: [
          { name: 'build', description: 'Build', persona: 'builder' },
          { name: 'review', description: 'Review', persona: 'reviewer', onFail: 'build', maxLoops: 2 },
        ],
      },
      personas: [
        { name: 'builder', description: 'Builds', prompt: 'You build.', permissions: 'full' },
        { name: 'reviewer', description: 'Reviews', prompt: 'You review.', verdict: true, writes: ['review.md'] },
      ],
    });

    onTestFinished(() => h.dispose());

    return h;
  }

  function commitWork(h: DriverHarness, task: TaskState, change: { file: string; content: string }): string {
    h.commitInWorktree(task, { files: { [change.file]: change.content }, message: `write ${change.file}` });

    return h.worktreeGit(task, 'rev-parse', 'HEAD');
  }

  it('passes FAC_PREV_HEAD to a re-review when new commits were added on top of the previous HEAD', async () => {
    const h = reviewHarness();
    const task = h.newTask();
    let firstHead = '';

    h.runner.enqueue(
      {
        turns: [
          {
            text: 'Built v1.',
            during: () => {
              firstHead = commitWork(h, task, { file: 'a.ts', content: 'export const a = 1;\n' });
            },
          },
        ],
      },
      { turns: [{ text: 'VERDICT: FAIL', files: { 'review.md': 'Fix a.' } }] },
      {
        turns: [
          {
            text: 'Built v2.',
            during: () => {
              commitWork(h, task, { file: 'a.ts', content: 'export const a = 2;\n' });
            },
          },
        ],
      },
      { turns: [{ text: 'VERDICT: PASS', files: { 'review.md': 'Fixed.' } }] }
    );

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    const firstReview = h.runner.runs[1]?.request.firstMessage ?? '';
    const secondReview = h.runner.runs[3]?.request.firstMessage ?? '';
    expect(firstReview).not.toContain('FAC_PREV_HEAD=');
    expect(secondReview).toContain(`FAC_PREV_HEAD=${firstHead}`);
    expect(done.runs[1]?.headRef).toBe(firstHead);
  });

  it('omits FAC_PREV_HEAD when history was rewritten or HEAD did not advance', async () => {
    const h = reviewHarness();
    const task = h.newTask();

    h.runner.enqueue(
      {
        turns: [
          {
            text: 'Built v1.',
            during: () => {
              commitWork(h, task, { file: 'a.ts', content: 'export const a = 1;\n' });
            },
          },
        ],
      },
      { turns: [{ text: 'VERDICT: FAIL', files: { 'review.md': 'Fix a.' } }] },
      {
        turns: [
          {
            text: 'Amended v1.',
            during: () => {
              h.worktreeGit(task, 'reset', '--hard', task.baseRef);
              commitWork(h, task, { file: 'a.ts', content: 'export const a = 2;\n' });
            },
          },
        ],
      },
      { turns: [{ text: 'VERDICT: FAIL', files: { 'review.md': 'Still fix.' } }] },
      { turns: [{ text: 'No new commit.' }] },
      { turns: [{ text: 'VERDICT: PASS', files: { 'review.md': 'Done.' } }] }
    );

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(h.runner.runs[3]?.request.firstMessage).not.toContain('FAC_PREV_HEAD=');
    expect(h.runner.runs[5]?.request.firstMessage).not.toContain('FAC_PREV_HEAD=');
  });
});
