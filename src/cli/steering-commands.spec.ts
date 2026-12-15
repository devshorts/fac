import { afterEach, describe, expect, it } from 'vitest';

import { DriverHarness } from '../testing/driver-harness.js';
import { RecordingCliContext } from '../testing/recording-cli-context.js';
import { buildProgram } from './program.js';

const harnesses: DriverHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach((created) => created.dispose());
});

function builderRepo(): DriverHarness {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'build', description: 'Build', persona: 'builder', gate: 'human' }] },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });
  harnesses.push(h);
  return h;
}

function blockedAtPr(): { h: DriverHarness; taskId: string } {
  const h = DriverHarness.create({
    workflow: {
      stages: [
        { name: 'build', description: 'Build', persona: 'builder' },
        { name: 'pr', description: 'Open PR', run: 'true', onFail: 'build', maxLoops: 1 },
      ],
    },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });
  harnesses.push(h);
  const task = h.newTask();
  h.store.save({ ...h.task(task.id), stage: 'pr', status: 'blocked' });
  return { h, taskId: task.id };
}

describe('fac resume', () => {
  it('fac resume --from sends a blocked task back', async () => {
    const { h, taskId } = blockedAtPr();
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['resume', taskId, '--from', 'build'], { from: 'user' });

    expect(context.out).toEqual(['Resumed T-001 from build.']);
    expect(h.store.readInbox(taskId, 0).events.at(-1)).toEqual({ type: 'resume', from: 'build', at: expect.any(String) });
  });

  it('starts a task created with --no-start', async () => {
    const h = builderRepo();
    const task = h.newTask();
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['resume', task.id], { from: 'user' });

    expect(context.out).toEqual(['Started T-001.']);
  });
});

describe('fac open', () => {
  it('prints the session name and resumes the session under that name', async () => {
    const h = builderRepo();
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Built.' }] });
    await h.drive(task.id);
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['open', task.id], { from: 'user' });

    expect(context.out).toEqual(['Opening fac T-001 build (builder)']);
    expect(context.interactive.map((target) => target.argv)).toEqual([
      ['fake-agent', '--resume', 'fake-session-1', '--name', 'fac T-001 build (builder)'],
    ]);
    expect(context.exitCodes).toEqual([0]);
  });
});

describe('fac pause', () => {
  it('records the source and reason, and the driver writes them into the note', async () => {
    const h = builderRepo();
    const task = h.newTask();
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['pause', task.id, '--source', 'skill', '--reason', 'waits for T-011'], {
      from: 'user',
    });
    const rested = await h.drive(task.id);

    expect(h.store.readInbox(task.id, 0).events).toEqual([
      expect.objectContaining({ type: 'pause', source: 'skill', reason: 'waits for T-011' }),
    ]);
    expect(rested.note).toBe('paused by skill: waits for T-011');
  });

  it('records cli as the source by default', async () => {
    const h = builderRepo();
    const task = h.newTask();

    await buildProgram(new RecordingCliContext(h.app)).parseAsync(['pause', task.id], { from: 'user' });

    expect(h.store.readInbox(task.id, 0).events).toEqual([expect.objectContaining({ type: 'pause', source: 'cli' })]);
  });
});

describe.each([
  { command: 'approve', args: [] as string[], expected: { type: 'approve' } },
  { command: 'reply', args: ['Use', 'Redis.'], expected: { type: 'reply', text: 'Use Redis.' } },
])('fac $command --source', ({ command, args, expected }) => {
  async function gatedTask(h: DriverHarness): Promise<string> {
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Built.' }] });
    await h.drive(task.id);
    return task.id;
  }

  it('records cli by default', async () => {
    const h = builderRepo();
    const taskId = await gatedTask(h);
    const before = h.store.readInbox(taskId, 0).nextCursor;

    await buildProgram(new RecordingCliContext(h.app)).parseAsync([command, taskId, ...args], { from: 'user' });

    expect(h.store.readInbox(taskId, before).events).toEqual([expect.objectContaining({ ...expected, source: 'cli' })]);
  });

  it('records --source skill', async () => {
    const h = builderRepo();
    const taskId = await gatedTask(h);
    const before = h.store.readInbox(taskId, 0).nextCursor;

    await buildProgram(new RecordingCliContext(h.app)).parseAsync([command, taskId, ...args, '--source', 'skill'], {
      from: 'user',
    });

    expect(h.store.readInbox(taskId, before).events).toEqual([expect.objectContaining({ ...expected, source: 'skill' })]);
  });

  it('rejects --source tui and writes nothing', async () => {
    const h = builderRepo();
    const taskId = await gatedTask(h);
    const before = h.store.readInbox(taskId, 0).nextCursor;

    const run = buildProgram(new RecordingCliContext(h.app)).parseAsync([command, taskId, ...args, '--source', 'tui'], {
      from: 'user',
    });

    await expect(run).rejects.toThrow('--source must be cli or skill, not "tui".');
    expect(h.store.readInbox(taskId, 0).nextCursor).toBe(before);
  });
});
