import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

import type { RunRecord, TaskStatus } from '../../../tasks/task-state.js';
import type { GhStubOptions } from '../../../testing/gh-stub.js';

import { FactoryError } from '../../../engine/errors.js';
import { anyString } from '../../../testing/asymmetric-matchers.js';
import { BriefFixture } from '../../../testing/brief-fixture.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { agentRun } from '../../../testing/fake-factory-app.js';
import { GhDriverHarness, type GhDriverHarnessOptions } from '../../../testing/gh-driver-harness.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { SplitFixture } from '../../../testing/split-fixture.js';
import { buildProgram } from '../../program.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

function builderRepo(): DriverHarness {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'build', description: 'Build', persona: 'builder', gate: 'human' }] },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });

  harnesses.push(h);

  return h;
}

/** A finished run whose session a message resumes. */
function sessionRun(stage: string): RunRecord {
  return {
    ...agentRun('r1', { stage, persona: 'builder', startedAt: '2026-01-01T09:00:00.000Z' }),
    sessionId: 'session-1',
  };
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

async function runCli(context: RecordingCliContext, ...args: string[]): Promise<void> {
  await buildProgram(context).parseAsync(args, { from: 'user' });
}

async function helpText(command: string): Promise<string> {
  let text = '';

  const program = buildProgram(new RecordingCliContext(builderRepo().app)).configureOutput({
    writeOut: chunk => (text += chunk),
  });

  await program.parseAsync(['help', command], { from: 'user' });

  return text;
}

describe('fac resume', () => {
  it('fac resume --from sends a blocked task back', async () => {
    const { h, taskId } = blockedAtPr();
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['resume', taskId, '--from', 'build'], { from: 'user' });

    expect(context.out).toEqual(['Resumed T-001 from build. A driver started for it.']);

    expect(h.store.readInbox(taskId, 0).events.at(-1)).toEqual({
      type: 'resume',
      from: 'build',
      at: anyString(),
    });
  });

  it('starts a task created with --no-start', async () => {
    const h = builderRepo();
    const task = h.newTask();
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['resume', task.id], { from: 'user' });

    expect(context.out).toEqual(['Resumed T-001. A driver started for it.']);
  });

  it('describes the wait for a slot in the help, without --ignore-dependencies', async () => {
    const text = await helpText('resume');

    expect(text.replace(/\s+/g, ' ')).toContain('The task starts once a slot is free and its turn comes');
    expect(text).not.toContain('--ignore-dependencies');
  });

  it('says that a resumed task waits for a free slot', async () => {
    const { h, taskId } = blockedAtPr();
    const context = new RecordingCliContext(h.app);
    ['Running', 'Running 2', 'Running 3'].forEach(title => h.lock(h.newTask(title).id));

    await runCli(context, 'resume', taskId);

    expect(context.out).toEqual([`Resumed ${taskId}. It goes on once a slot is free and its turn comes.`]);
    expect(h.starter.started).toEqual([]);
  });
});

describe('fac force-run', () => {
  it('describes the command and --ignore-dependencies in the help, with examples', async () => {
    const text = await helpText('force-run');

    expect(text.replace(/\s+/g, ' ')).toContain(
      '--ignore-dependencies Start a queued task although a task it depends on is not done; ' +
        'it still waits before a stage with waitForDependencies'
    );

    expect(text.replace(/\s+/g, ' ')).toContain('No other command does; fac resume waits its turn');

    expect(text).toContain(
      '$ fac force-run T-002 --ignore-dependencies\n      Start a queued task before the tasks it waits for are done'
    );
  });

  it('starts a task at once although every slot is taken', async () => {
    const { h, taskId } = blockedAtPr();
    const context = new RecordingCliContext(h.app);
    ['Running', 'Running 2', 'Running 3'].forEach(title => h.lock(h.newTask(title).id));

    await runCli(context, 'force-run', taskId);

    expect(context.out).toEqual([`Started ${taskId}, ignoring maxParallel and the queue order.`]);
    expect(h.starter.started).toEqual([taskId]);
  });
});

describe('fac resume with an open dependency', () => {
  /** T-002 depends on T-001, which is not done. */
  function dependentRepo(status: TaskStatus) {
    const h = builderRepo();
    const first = h.newTask('First').id;
    const second = h.newTask('Second').id;
    h.app.addDependency(second, first);
    h.store.save({ ...h.task(second), status });

    return { h, first, context: new RecordingCliContext(h.app) };
  }

  it('refuses a queued task and names the dependency', async () => {
    const { h, context } = dependentRepo('ready');

    await expect(runCli(context, 'resume', 'T-002')).rejects.toThrow(
      new FactoryError('T-002 waits for T-001; run `fac force-run T-002 --ignore-dependencies` to start it anyway.')
    );

    expect(h.starter.started).toEqual([]);
  });

  it('starts a queued task with force-run --ignore-dependencies', async () => {
    const { h, context } = dependentRepo('ready');

    await runCli(context, 'force-run', 'T-002', '--ignore-dependencies');

    expect(context.out).toEqual(['Started T-002, ignoring maxParallel and the queue order.']);
    expect(h.starter.started).toEqual(['T-002']);
  });

  it('refuses a task in awaiting_tasks, also by force, until the dependency is done', async () => {
    const { h, first, context } = dependentRepo('awaiting_tasks');

    const refusal = new FactoryError(
      'T-002 waits at "build" for T-001; it goes on by itself when they are done. ' +
        '`fac queue after T-002 <dep> --remove` drops a dependency.'
    );

    await expect(runCli(context, 'resume', 'T-002')).rejects.toThrow(refusal);
    await expect(runCli(context, 'force-run', 'T-002', '--ignore-dependencies')).rejects.toThrow(refusal);
    expect(h.starter.started).toEqual([]);

    h.store.save({ ...h.task(first), status: 'done' });
    await runCli(context, 'resume', 'T-002');

    expect(context.out).toEqual(['Resumed T-002. A driver started for it.']);
    expect(h.starter.started).toEqual(['T-002']);
  });

  it('resumes a paused task with no runs', async () => {
    const { h, context } = dependentRepo('paused');

    await runCli(context, 'resume', 'T-002');

    expect(context.out).toEqual(['Resumed T-002. A driver started for it.']);
    expect(h.app.inboxEvents('T-002')).toEqual([{ type: 'resume', at: anyString() }]);
  });
});

describe('fac split', () => {
  it('prints each new task with what it waits for, and a worktree it keeps', async () => {
    const f = new SplitFixture();
    const parent = await f.propose(f.h.newTask(), { key: 'store' }, { key: 'page', dependsOn: ['store'] });
    f.h.repo.writeFile(`${parent.worktree}/notes.txt`, 'mine');
    const context = new RecordingCliContext(f.h.app);

    await buildProgram(context).parseAsync(['split', parent.id, '--source', 'skill'], { from: 'user' });

    expect(context.out).toEqual([
      [
        'Split T-001 into 2 tasks:',
        'T-002 Add store',
        'T-003 Add page (waits for T-002)',
        'Kept the worktree of T-001: it has uncommitted changes. Remove it with `fac clean T-001`; ' +
          'commit its changes first, or add --force to discard them.',
      ].join('\n'),
    ]);

    expect(f.h.app.decisionLog(parent.id)).toMatchObject([{ kind: 'split', source: 'skill' }]);
  });

  it('prints what stays unfinished', async () => {
    const f = new SplitFixture();
    const parent = await f.propose(f.h.newTask(), { key: 'store' }, { key: 'page' });
    f.h.starter.failWith = new Error('spawn failed');
    const context = new RecordingCliContext(f.h.app);

    await buildProgram(context).parseAsync(['split', parent.id], { from: 'user' });

    expect(context.out.join('\n')).toContain('\nCould not start the new tasks: spawn failed.');
  });

  it('fails for a task without a proposed split', async () => {
    const h = builderRepo();
    const task = h.newTask();
    const context = new RecordingCliContext(h.app);

    await expect(buildProgram(context).parseAsync(['split', task.id], { from: 'user' })).rejects.toThrow(
      'Cannot split T-001: it is ready'
    );
  });
});

describe('fac say', () => {
  it('says that an agent updates the brief of a queued task and how to read the reply', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const context = new RecordingCliContext(f.h.app);

    await buildProgram(context).parseAsync(['say', task.id, 'Support', 'SSO', 'too'], { from: 'user' });

    expect(context.out).toEqual(['Sent to T-001; an agent is updating its brief.\nRead the reply: fac logs T-001 -f']);
    expect(f.h.starter.briefUpdates).toEqual([task.id]);
  });

  it('says only that it sent a message to a task that has started', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.save(task.id, { status: 'blocked', runs: [sessionRun('sketch')] });
    const context = new RecordingCliContext(f.h.app);

    await buildProgram(context).parseAsync(['say', task.id, 'Support SSO too'], { from: 'user' });

    expect(context.out).toEqual(['Sent to T-001.']);
    expect(f.h.starter).toMatchObject({ started: [task.id], briefUpdates: [] });
  });

  it('says that the gate stays open', async () => {
    const h = builderRepo();
    const task = h.newTask();
    h.store.save({ ...h.task(task.id), status: 'awaiting_gate', runs: [sessionRun('build')] });
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['say', task.id, 'What if I pick the second?'], { from: 'user' });

    expect(context.out).toEqual(['Sent to T-001. The gate stays open.']);
    expect(h.app.inboxEvents(task.id).map(event => event.type)).toEqual(['message']);
  });

  it('fails and sends nothing when the persona that updates briefs is missing', async () => {
    const f = new BriefFixture({ personas: [BriefFixture.sketcher] });
    const task = f.queued();
    const context = new RecordingCliContext(f.h.app);

    await expect(
      buildProgram(context).parseAsync(['say', task.id, 'Support SSO too'], { from: 'user' })
    ).rejects.toThrow(FactoryError);

    expect(context.out).toEqual([]);
    expect(f.h.app.inboxEvents(task.id)).toEqual([]);
  });
});

describe('fac brainstorm', () => {
  it('holds a task at its gate, takes a message, and opens the gate again', async () => {
    const h = builderRepo();
    const task = h.newTask();
    h.store.save({ ...h.task(task.id), status: 'awaiting_gate', runs: [sessionRun('build')] });
    const context = new RecordingCliContext(h.app);

    await runCli(context, 'brainstorm', task.id);
    await h.drive(task.id);
    await runCli(context, 'brainstorm', task.id);
    await h.drive(task.id);
    await runCli(context, 'brainstorm', task.id, '--off');

    expect(context.out).toEqual([
      'Brainstorm mode on for T-001. Its gate closes until you end the brainstorm.',
      'T-001 is already in brainstorm mode.',
      'Ended the brainstorm of T-001. Its gate is open again.',
    ]);

    expect((await h.drive(task.id)).status).toBe('awaiting_gate');
  });

  it('says that a message keeps a held task in the mode', async () => {
    const h = builderRepo();
    const task = h.newTask();
    h.store.save({ ...h.task(task.id), status: 'brainstorming', runs: [sessionRun('build')] });
    const context = new RecordingCliContext(h.app);

    await runCli(context, 'say', task.id, 'Why?');

    expect(context.out).toEqual(['Sent to T-001. The task stays in brainstorm mode.']);
  });

  it('refuses --off for a task that is not in the mode', async () => {
    const h = builderRepo();
    const task = h.newTask();

    await expect(runCli(new RecordingCliContext(h.app), 'brainstorm', task.id, '--off')).rejects.toThrow(
      new FactoryError('T-001 is not in brainstorm mode. Turn it on with `fac brainstorm T-001`.')
    );
  });

  it('explains --off in the help, with an example', async () => {
    let text = '';
    const program = buildProgram(new RecordingCliContext(builderRepo().app));
    program.configureOutput({ writeOut: chunk => (text += chunk) });

    await program.parseAsync(['help', 'brainstorm'], { from: 'user' });

    expect(text.replace(/\s+/g, ' ')).toContain('--off End the brainstorm;');
    expect(text).toContain('$ fac brainstorm T-001 --off');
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

    expect(context.interactive.map(target => target.argv)).toEqual([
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
        buildProgram(new RecordingCliContext(h.app)).parseAsync([command, taskId, ...args, ...options], {
          from: 'user',
        }),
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

/** A repo with one held task titled "Add login", whose gh answers per `gh`. */
class StubbedGhRepo extends GhDriverHarness {
  readonly context: RecordingCliContext;
  readonly taskId: string;

  constructor(gh: GhStubOptions = {}, options: Pick<GhDriverHarnessOptions, 'ghMissing'> = {}) {
    super({ ...options, gh });

    this.taskId = this.h.newTask('Add login').id;
    this.context = new RecordingCliContext(this.h.app);
  }

  /** Runs a command and returns the lines it printed to stdout. */
  async run(...args: string[]): Promise<string[]> {
    const before = this.context.out.length;
    await buildProgram(this.context).parseAsync(args, { from: 'user' });

    return this.context.out.slice(before);
  }

  /** Everything a rename may write. */
  written() {
    return {
      state: this.h.task(this.taskId),
      brief: this.h.taskFile(this.taskId, 'brief.md'),
      inbox: this.h.app.inboxEvents(this.taskId),
    };
  }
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

    await buildProgram(new RecordingCliContext(h.app)).parseAsync(['cancel', task.id, '--source', 'skill'], {
      from: 'user',
    });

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

  it('prints the failed lookup and exits 1', async () => {
    const repo = new StubbedGhRepo({ prNumber: 23, failPrView: true });
    repo.h.repo.addBareOrigin();

    const printed = await repo.run('cancel', repo.taskId);

    expect(printed).toContainEqual(expect.stringMatching(/^pull-request: gh pr view .* failed: could not view$/));
    expect(repo.written().state.status).toBe('cancelled');
    expect(repo.context.exitCodes).toEqual([1]);
  });

  it('prints no PR found and exits 0 when the branch has no pull request', async () => {
    const repo = new StubbedGhRepo();
    repo.h.repo.addBareOrigin();

    expect(await repo.run('cancel', repo.taskId)).toContain('pull-request: no PR found');
    expect(repo.context.exitCodes).toEqual([]);
  });

  it('does not report a failed lookup without a git remote', async () => {
    const repo = new StubbedGhRepo({ failPrView: true });

    expect(await repo.run('cancel', repo.taskId)).toContain('pull-request: no PR found');
    expect(repo.context.exitCodes).toEqual([]);
  });
});

describe('fac done', () => {
  function pausedTask(): { h: DriverHarness; taskId: string } {
    const h = builderRepo();
    const task = h.newTask();
    h.store.save({ ...task, status: 'paused' });

    return { h, taskId: task.id };
  }

  function runDone(h: DriverHarness, args: string[]): Promise<RecordingCliContext> {
    const context = new RecordingCliContext(h.app);

    return buildProgram(context)
      .parseAsync(['done', ...args], { from: 'user' })
      .then(() => context);
  }

  it.each([
    { args: [], source: 'cli', who: 'CLI' },
    { args: ['--source', 'skill'], source: 'skill', who: 'Claude session' },
  ])('asks the driver to end the task for $source', async ({ args, source, who }) => {
    const { h, taskId } = pausedTask();

    const context = await runDone(h, [taskId, '--reason', 'works as designed', ...args]);

    expect(context.out).toEqual(['Ending T-001 as done; its driver removes the worktree and branch.']);

    expect(h.app.inboxEvents(taskId)).toEqual([
      expect.objectContaining({ type: 'done', source, reason: 'works as designed' }),
    ]);

    const decisions = new RecordingCliContext(h.app);
    await buildProgram(decisions).parseAsync(['decisions', taskId], { from: 'user' });
    expect(decisions.out.join('\n')).toMatch(new RegExp(`- +done +${who} +works as designed`));
  });

  it('leaves a done task whose note fac status prints', async () => {
    const { h, taskId } = pausedTask();
    await runDone(h, [taskId, '--reason', 'works as designed']);
    await h.drive(taskId);
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['status', taskId], { from: 'user' });

    expect(context.out.join('\n')).toContain('note       no change needed (cli at build): works as designed');
  });

  it.each([
    { name: 'no reason', args: [], message: 'Give a reason, e.g. fac done T-001 --reason "works as designed"' },
    {
      name: 'a blank reason',
      args: ['--reason', ' '],
      message: 'Give a reason, e.g. fac done T-001 --reason "works as designed"',
    },
    {
      name: 'an unknown source',
      args: ['--reason', 'x', '--source', 'tui'],
      message: '--source must be cli or skill, not "tui".',
    },
  ])('refuses $name', async ({ args, message }) => {
    const { h, taskId } = pausedTask();

    await expect(runDone(h, [taskId, ...args])).rejects.toThrow(new FactoryError(message));

    expect(h.app.inboxEvents(taskId)).toEqual([]);
  });
});

describe('fac rename', () => {
  it('renames a task from an unquoted title', async () => {
    const repo = new StubbedGhRepo();

    const printed = await repo.run('rename', repo.taskId, 'New', 'title');

    expect(printed).toEqual(['Renamed T-001: New title']);
    expect(repo.context.exitCodes).toEqual([]);
    const status = (await repo.run('status', repo.taskId, '--json')).join('\n');
    expect(JSON.parse(status)).toMatchObject([{ task: { id: 'T-001', title: 'New title' } }]);
  });

  it.each(['status', 'queue'])('%s shows the new title', async command => {
    const repo = new StubbedGhRepo();

    await repo.run('rename', repo.taskId, 'New title');

    const text = (await repo.run(command)).join('\n');

    expect(text).toContain('New title');
    expect(text).not.toContain('Add login');
  });

  it('trims the title', async () => {
    const repo = new StubbedGhRepo();

    expect(await repo.run('rename', repo.taskId, '  New title  ')).toEqual(['Renamed T-001: New title']);
    expect(repo.written().state.title).toBe('New title');
  });

  it.each(['', '  '])('rejects the blank title %j and changes nothing', async title => {
    const repo = new StubbedGhRepo();
    const before = repo.written();

    const renaming = repo.run('rename', repo.taskId, title);

    await expect(renaming).rejects.toThrow(FactoryError);
    await expect(renaming).rejects.toThrow(/^A task needs a title, e\.g\. fac rename T-001 "Add dark mode"$/);
    expect(repo.written()).toEqual(before);
  });

  it('rejects an unknown id', async () => {
    const repo = new StubbedGhRepo();

    const renaming = repo.run('rename', 'T-999', 'New title');

    await expect(renaming).rejects.toThrow(FactoryError);
    await expect(renaming).rejects.toThrow('No task T-999');
  });

  it('names the pull request it renamed', async () => {
    const repo = new StubbedGhRepo({ prNumber: 23 });

    expect(await repo.run('rename', repo.taskId, 'New title')).toEqual(['Renamed T-001: New title', 'Renamed PR #23.']);
  });

  it('keeps the title, names gh pr edit and exits 1 when the edit fails; a rerun retries it', async () => {
    const repo = new StubbedGhRepo({ prNumber: 23, failPrEdit: true });

    const first = await repo.run('rename', repo.taskId, 'New title');

    expect(first).toEqual(['Renamed T-001: New title']);

    expect(repo.context.err).toEqual(['gh pr edit 23 failed: could not edit. Run the same command again to retry.']);

    expect(repo.context.exitCodes).toEqual([1]);
    expect(repo.written().state.title).toBe('New title');

    repo.gh.update({ prNumber: 23 });
    const second = await repo.run('rename', repo.taskId, 'New title');

    expect(second).toEqual(['Renamed T-001: New title', 'Renamed PR #23.']);
    expect(repo.context.exitCodes).toEqual([1]);
    expect(repo.gh.calls().filter(call => call.startsWith('pr edit'))).toHaveLength(2);
    expect(repo.written().inbox).toHaveLength(1);
  });

  it('names gh pr view and exits 1 when the lookup fails; a rerun renames the pull request', async () => {
    const repo = new StubbedGhRepo({ prNumber: 23, failPrView: true });
    repo.h.repo.addBareOrigin();

    const first = await repo.run('rename', repo.taskId, 'New title');

    const { state, brief } = repo.written();

    expect(first).toEqual(['Renamed T-001: New title']);

    expect(repo.context.err).toEqual([
      `gh pr view ${state.branch} failed: could not view. Run the same command again to retry.`,
    ]);

    expect(repo.context.exitCodes).toEqual([1]);
    expect(state.title).toBe('New title');
    expect(brief).toMatch(/^# New title\n/);
    expect(repo.gh.calls().filter(call => call.startsWith('pr edit'))).toEqual([]);

    repo.gh.update({ prNumber: 23 });
    const second = await repo.run('rename', repo.taskId, 'New title');

    expect(second).toEqual(['Renamed T-001: New title', 'Renamed PR #23.']);
    expect(repo.context.exitCodes).toEqual([1]);
    expect(repo.written().inbox).toHaveLength(1);
  });

  it('reports a missing gh', async () => {
    const repo = new StubbedGhRepo({}, { ghMissing: true });
    repo.h.repo.addBareOrigin();

    await repo.run('rename', repo.taskId, 'New title');

    expect(repo.context.err).toEqual([expect.stringMatching(/^gh pr view .* failed: Could not start gh/)]);
    expect(repo.context.exitCodes).toEqual([1]);
    expect(repo.written().state.title).toBe('New title');
  });

  it.each<[string, GhStubOptions]>([
    ['there is no pull request', {}],
    ['the pull request is closed', { prNumber: 23, prState: 'CLOSED' }],
    ['the pull request is merged', { prNumber: 23, prState: 'MERGED' }],
  ])('prints only the new title when %s', async (_name, gh) => {
    const repo = new StubbedGhRepo(gh);
    repo.h.repo.addBareOrigin();

    expect(await repo.run('rename', repo.taskId, 'New title')).toEqual(['Renamed T-001: New title']);
    expect(repo.context.err).toEqual([]);
    expect(repo.context.exitCodes).toEqual([]);
  });

  it('does not report a failed lookup without a git remote', async () => {
    const repo = new StubbedGhRepo({ failPrView: true });

    expect(await repo.run('rename', repo.taskId, 'New title')).toEqual(['Renamed T-001: New title']);
    expect(repo.context.err).toEqual([]);
    expect(repo.context.exitCodes).toEqual([]);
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

  it('names the local branch a done task leaves behind and the command that removes it', async () => {
    const h = builderRepo();
    const task = h.newTask();
    h.store.save({ ...h.task(task.id), status: 'done' });
    h.app.clean(task.id, { force: false });
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['delete', task.id], { from: 'user' });

    expect(context.out).toEqual([
      `Deleted .factory/tasks/${task.id}/.`,
      `Kept branch ${task.branch}; remove it with \`git branch -D ${task.branch}\`.`,
    ]);
  });

  it('refuses a task that is not cancelled or done', async () => {
    const h = builderRepo();
    const task = h.newTask();

    const running = buildProgram(new RecordingCliContext(h.app)).parseAsync(['delete', task.id], { from: 'user' });

    await expect(running).rejects.toThrow(FactoryError);
    expect(fs.existsSync(h.repo.paths.taskDir(task.id))).toBe(true);
  });
});
