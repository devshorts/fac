import { afterEach, describe, expect, it, vi } from 'vitest';

import type { StackLinkReport } from '../../engine/app/stack-linker.js';

import { FactoryError } from '../../engine/errors.js';
import { BriefFixture } from '../../testing/brief-fixture.js';
import { DriverHarness } from '../../testing/driver-harness.js';
import { ManualTimerScheduler } from '../../testing/manual-timer-scheduler.js';
import { RecordingCliContext } from '../../testing/recording-cli-context.js';
import { buildProgram } from '../program.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

function harness(): DriverHarness {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'build', description: 'Build', persona: 'builder' }] },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });

  harnesses.push(h);

  return h;
}

async function prBody(h: DriverHarness, id: string): Promise<RecordingCliContext> {
  const context = new RecordingCliContext(h.app);
  await buildProgram(context).parseAsync(['pr-body', id], { from: 'user' });

  return context;
}

describe('fac pr-body', () => {
  it('prints the body for a task', async () => {
    const h = harness();
    const task = h.newTask();

    const context = await prBody(h, task.id);

    expect(context.out).toEqual([
      'Let users log in.\n\nTask T-001: the full plan lives in the task folder, .factory/tasks/T-001/.',
    ]);
  });

  it('prints pr-description.md and the artifact link when the task has them', async () => {
    const h = harness();
    const task = h.newTask();
    h.store.writeTaskFile(task.id, 'pr-description.md', 'We add login.\n');
    h.app.recordArtifact(task.id, 'https://claude.ai/artifact/abc');

    const context = await prBody(h, task.id);

    expect(context.out).toEqual([
      'We add login.\n\n## Artifacts\n\n- https://claude.ai/artifact/abc\n\n' +
        'Task T-001: the full plan lives in the task folder, .factory/tasks/T-001/.',
    ]);
  });

  it('fails for an unknown task', async () => {
    const h = harness();

    await expect(prBody(h, 'T-404')).rejects.toThrow(new FactoryError('No task T-404'));
  });
});

describe('fac link-stack', () => {
  async function linkStack(h: DriverHarness, id: string): Promise<Pick<RecordingCliContext, 'err' | 'out'>> {
    const context = new RecordingCliContext(h.app);
    await buildProgram(context).parseAsync(['link-stack', id], { from: 'user' });

    return { out: context.out, err: context.err };
  }

  async function outputFor(report: StackLinkReport): Promise<Pick<RecordingCliContext, 'err' | 'out'>> {
    const h = harness();
    vi.spyOn(h.app, 'linkStack').mockResolvedValue(report);

    return linkStack(h, 'T-003');
  }

  it('prints the linked pull requests and what gh said', async () => {
    const report = { kind: 'linked' as const, numbers: [12, 13], output: 'Stack created', problems: [] };

    expect(await outputFor(report)).toEqual({ out: ['Linked #12, #13 as a stack.', 'Stack created'], err: [] });
  });

  it('prints why the stack was not linked, and each description problem, on stderr', async () => {
    const report = { kind: 'notLinked' as const, reason: 'no gh stack', problems: ['gh pr edit 12 failed: locked'] };

    expect(await outputFor(report)).toEqual({
      out: [],
      err: ['The stack was not linked: no gh stack', 'gh pr edit 12 failed: locked'],
    });
  });

  it('prints nothing for a task that is not stacked', async () => {
    const h = harness();
    const task = h.newTask();

    expect(await linkStack(h, task.id)).toEqual({ out: [], err: [] });
  });

  it('fails for an unknown task', async () => {
    await expect(linkStack(harness(), 'T-404')).rejects.toThrow(new FactoryError('No task T-404'));
  });
});

describe('fac queue-parts', () => {
  it('prints the task made for each file, and the one it already has on a second run', async () => {
    const h = harness();
    const task = h.newTask();
    h.store.writeTaskFile(task.id, 'part-2.md', '# Add logout\n');
    h.store.writeTaskFile(task.id, 'part-3.md', '# Add session list\n');
    const context = new RecordingCliContext(h.app);

    const run = () =>
      buildProgram(context).parseAsync(['queue-parts', task.id, 'part-2.md', 'part-3.md'], { from: 'user' });

    await run();
    await run();

    expect(context.out).toEqual([
      'Queued part-2.md as T-002, after T-001.',
      'Queued part-3.md as T-003, after T-002.',
      'part-2.md is already T-002.',
      'part-3.md is already T-003.',
    ]);
  });

  it('prints a failed start on stderr and still says that the part is queued', async () => {
    const h = harness();
    const task = h.newTask();
    const waiting = h.newTask('Waiting');
    h.store.save({ ...h.task(waiting.id), hold: undefined });
    h.store.writeTaskFile(task.id, 'part-2.md', '# Add logout\n');
    h.starter.failWith = new Error('spawn EAGAIN');
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['queue-parts', task.id, 'part-2.md'], { from: 'user' });

    expect(context.out).toEqual(['Queued part-2.md as T-003, after T-001.']);
    expect(context.err).toEqual(['T-003 is queued, but starting queued tasks failed: spawn EAGAIN']);
  });
});

describe('fac update-brief', () => {
  async function updateBrief(f: BriefFixture, taskId: string): Promise<string[]> {
    const context = new RecordingCliContext(f.h.app);
    await buildProgram(context).parseAsync(['update-brief', taskId], { from: 'user' });

    return context.out;
  }

  it('runs the update in this process and says that it ended', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.app.say(task.id, 'Support SSO too.');
    f.h.runner.enqueue(BriefFixture.answer('Done.'));

    expect(await updateBrief(f, task.id)).toEqual(['T-001: the brief update ended']);
    expect(f.h.runner.runs).toHaveLength(1);
  });

  it('says why the update failed', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.app.say(task.id, 'Support SSO too.');
    f.h.runner.enqueue({ turns: [{ text: 'Oops.' }], exitCode: 2 });

    expect(await updateBrief(f, task.id)).toEqual([
      'T-001: the brief update failed: the brief agent exited with code 2',
    ]);
  });

  it('says that another process runs the update', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.app.say(task.id, 'Support SSO too.');
    f.lockBrief(task.id);

    expect(await updateBrief(f, task.id)).toEqual(['T-001: another process is updating the brief']);
  });

  it('says that a pending pause keeps the message unread', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.app.say(task.id, 'Support SSO too.');
    f.h.append(task.id, { type: 'pause', at: f.h.at() });

    expect(await updateBrief(f, task.id)).toEqual(['T-001: no agent has read the message yet']);
    expect(f.h.runner.runs).toEqual([]);
  });
});

describe('fac drive', () => {
  it('prints its result, then starts a held task once nothing holds it', async () => {
    const timers = new ManualTimerScheduler();

    const h = DriverHarness.create({
      workflow: { stages: [{ name: 'land', description: 'Land', run: 'true', waitForConflicts: true }] },
      personas: [],
      timers,
    });

    harnesses.push(h);
    const conflicted = h.newTask('Conflicted');
    h.store.save({ ...conflicted, openConflict: { stage: 'land', since: h.at() } });
    const held = h.newTask('Held').id;
    const context = new RecordingCliContext(h.app);

    const driving = buildProgram(context).parseAsync(['drive', held], { from: 'user' });

    await vi.waitFor(() => {
      expect(timers.pendingCount).toBe(1);
    });

    expect(context.out).toEqual([`${held} is awaiting_tasks`]);
    expect(h.starter.started).toEqual([]);

    h.setStatus(conflicted.id, 'paused');
    timers.advance(10_000);
    await driving;

    expect(h.starter.started).toEqual([held]);
  });
});
