import fs from 'node:fs';

import type { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';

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
  async function atGate() {
    const h = builderRepo();
    const taskId = h.newTask().id;
    h.runner.enqueue({ turns: [{ text: 'Built.' }] });
    await h.drive(taskId);
    const { nextCursor } = h.store.readInbox(taskId, 0);
    return {
      newEvents: () => h.store.readInbox(taskId, nextCursor).events,
      run: (...options: string[]) =>
        buildProgram(new RecordingCliContext(h.app)).parseAsync([command, taskId, ...args, ...options], { from: 'user' }),
    };
  }

  it('records cli by default', async () => {
    const { newEvents, run } = await atGate();

    await run();

    expect(newEvents()).toEqual([expect.objectContaining({ ...expected, source: 'cli' })]);
  });

  it('records --source skill', async () => {
    const { newEvents, run } = await atGate();

    await run('--source', 'skill');

    expect(newEvents()).toEqual([expect.objectContaining({ ...expected, source: 'skill' })]);
  });

  it('rejects --source tui and writes nothing', async () => {
    const { newEvents, run } = await atGate();

    await expect(run('--source', 'tui')).rejects.toThrow('--source must be cli or skill, not "tui".');
    expect(newEvents()).toEqual([]);
  });
});

function helpText(program: Command, name: string): string {
  const command = program.commands.find((candidate) => candidate.name() === name);
  if (command === undefined) throw new Error(`no ${name} command`);
  let text = '';
  command.configureOutput({ writeOut: (chunk) => (text += chunk) });
  command.outputHelp();
  return text;
}

describe('fac cancel', () => {
  it('cancels the task, prints one line per step and exits 0', async () => {
    const h = builderRepo();
    const task = h.newTask();
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['cancel', task.id, '--reason', 'dup of T-010'], { from: 'user' });

    expect(h.task(task.id)).toMatchObject({ status: 'cancelled', note: 'cancelled by cli: dup of T-010' });
    expect(context.out).toEqual([
      'driver: no driver running',
      'status: cancelled by cli: dup of T-010',
      'queue: no queued task waits for it',
      `worktree: removed ${task.worktree}`,
      `branch: deleted ${task.branch}`,
      expect.stringMatching(/^pull-request: /),
      'remote-branch: no branch on origin',
      `Cancelled ${task.id}.`,
    ]);
    expect(context.exitCodes).toEqual([]);
  });

  it('records skill as the source when asked', async () => {
    const h = builderRepo();
    const task = h.newTask();

    await buildProgram(new RecordingCliContext(h.app)).parseAsync(['cancel', task.id, '--source', 'skill'], { from: 'user' });

    expect(h.task(task.id).note).toBe('cancelled by skill');
  });

  it('succeeds again on a task it already cancelled', async () => {
    const h = builderRepo();
    const task = h.newTask();
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['cancel', task.id], { from: 'user' });
    await buildProgram(context).parseAsync(['cancel', task.id], { from: 'user' });

    expect(context.out).toContain('status: already cancelled');
    expect(context.exitCodes).toEqual([]);
  });

  it('refuses a done task with a one-line error', async () => {
    const h = builderRepo();
    const task = h.newTask();
    h.store.save({ ...h.task(task.id), status: 'done' });

    const running = buildProgram(new RecordingCliContext(h.app)).parseAsync(['cancel', task.id], { from: 'user' });

    await expect(running).rejects.toThrow(FactoryError);
    await expect(running).rejects.toThrow(/^Cannot cancel T-001: it is done\.$/);
    expect(h.task(task.id).status).toBe('done');
  });
});

describe('fac delete', () => {
  it('removes the folder of a cancelled task', async () => {
    const h = builderRepo();
    const task = h.newTask();
    const context = new RecordingCliContext(h.app);
    await buildProgram(context).parseAsync(['cancel', task.id], { from: 'user' });

    await buildProgram(context).parseAsync(['delete', task.id], { from: 'user' });

    expect(fs.existsSync(h.repo.paths.taskDir(task.id))).toBe(false);
    expect(context.out.at(-1)).toBe(`Deleted .factory/tasks/${task.id}/.`);
  });

  it('refuses a task that is not cancelled or done', async () => {
    const h = builderRepo();
    const task = h.newTask();

    const running = buildProgram(new RecordingCliContext(h.app)).parseAsync(['delete', task.id], { from: 'user' });

    await expect(running).rejects.toThrow(FactoryError);
    expect(fs.existsSync(h.repo.paths.taskDir(task.id))).toBe(true);
  });
});

describe('fac cancel and fac delete help', () => {
  it.each(['cancel', 'delete'])('%s --help prints a description and examples', (name) => {
    const h = builderRepo();

    const text = helpText(buildProgram(new RecordingCliContext(h.app)), name);

    expect(text).toMatch(new RegExp(`Usage: fac ${name} `));
    expect(text).toContain('Examples:');
  });
});
