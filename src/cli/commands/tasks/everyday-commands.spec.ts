import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../../../engine/engine-contracts.js';
import type { BranchChecks } from '../../../github/branch-checks.js';

import { initFactory } from '../../../config/init.js';
import { heldMessagesNote, RESUME_FAILURE_REASONS } from '../../../engine/driver/personas/held-messages.js';
import { taskSlug } from '../../../engine/tasks/task-slug.js';
import { processEnvironment } from '../../../env/process.environment.js';
import { GhBranchChecks } from '../../../github/branch-checks.js';
import { NodeProcessLauncher } from '../../../process/node-process-launcher.js';
import { TASK_TITLE_MAX } from '../../../tasks/task-title.js';
import { BriefFixture } from '../../../testing/brief-fixture.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { GateFixture } from '../../../testing/gate-fixture.js';
import { NODE_REPO_FILES } from '../../../testing/onboarding-fixture.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { Rendezvous } from '../../../testing/rendezvous.js';
import { TastingWorkflow } from '../../../testing/tasting-workflow.js';
import { TempRepo } from '../../../testing/temp-repo.js';
import { buildProgram } from '../../program.js';

const harnesses: Array<Pick<DriverHarness, 'dispose'>> = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

/** A two-stage repo plus a CLI context over its app. */
class EverydayCli {
  readonly h = DriverHarness.create({
    workflow: {
      stages: [
        { name: 'intake', description: 'Intake', persona: 'intake' },
        { name: 'build', description: 'Build', persona: 'builder' },
      ],
    },
    personas: [
      { name: 'intake', description: 'Intake', prompt: 'You take in.' },
      { name: 'builder', description: 'Builds', prompt: 'You build.' },
    ],
  });

  readonly context = new RecordingCliContext(this.h.app);

  constructor() {
    harnesses.push(this.h);
  }

  async run(...args: string[]): Promise<string> {
    const start = this.context.out.length;
    await buildProgram(this.context).parseAsync(args, { from: 'user' });

    return this.context.out.slice(start).join('\n');
  }
}

describe('fac new', () => {
  function briefOf(cli: EverydayCli, taskId: string): string | undefined {
    return cli.h.store.readTaskFile(taskId, 'brief.md');
  }

  it('takes its text as the brief and derives the title', async () => {
    const cli = new EverydayCli();

    await cli.run('new', '--no-start', 'Fix', 'login', 'timeout');

    const task = cli.h.task('T-001');
    expect(briefOf(cli, 'T-001')).toBe('# Fix login timeout\n\nFix login timeout');
    expect(task.title).toBe('Fix login timeout');
    expect(task.branch).toContain(taskSlug('Fix login timeout'));
  });

  it('keeps fac rename working on a derived title', async () => {
    const cli = new EverydayCli();
    await cli.run('new', '--no-start', 'Fix', 'login', 'timeout');

    await cli.run('rename', 'T-001', 'Better');

    expect(cli.h.task('T-001').title).toBe('Better');
    expect(briefOf(cli, 'T-001')).toBe('# Better\n\nFix login timeout');
  });

  it('takes the title from the first line of multi-line text', async () => {
    const cli = new EverydayCli();

    await cli.run('new', '--no-start', 'Line one\nline two');

    expect(cli.h.task('T-001').title).toBe('Line one');
    expect(briefOf(cli, 'T-001')).toContain('Line one\nline two');
  });

  it('caps the title of a long first line', async () => {
    const cli = new EverydayCli();

    await cli.run('new', '--no-start', `${'word '.repeat(24)}end`);

    expect(cli.h.task('T-001').title.length).toBeLessThanOrEqual(TASK_TITLE_MAX);
  });

  it('reads the brief from --brief-file and takes the title from its first line', async () => {
    const cli = new EverydayCli();
    const file = path.join(cli.h.repo.root, 'billing.md');
    fs.writeFileSync(file, '# Rework billing\n\nMove invoices to the new API.\n');

    await cli.run('new', '--no-start', '--brief-file', file);

    expect(cli.h.task('T-001').title).toBe('Rework billing');
    expect(briefOf(cli, 'T-001')).toContain('Move invoices to the new API.');
  });

  it('rejects text together with --brief-file', async () => {
    const cli = new EverydayCli();

    const creating = cli.run('new', 'X', '--brief-file', 'f.md');

    await expect(creating).rejects.toThrow('Pass the brief as text or with --brief-file; both were given.');
  });

  it('asks for the brief, with an example, when none is given', async () => {
    const cli = new EverydayCli();

    await expect(cli.run('new', '--no-start')).rejects.toThrow(/e\.g\. fac new Fix login timeout/);
  });

  it('no longer takes --brief', () => {
    const command = buildProgram(new EverydayCli().context).commands.find(entry => entry.name() === 'new');

    expect(command?.options.map(option => option.long)).not.toContain('--brief');
  });

  it('documents the text, --brief-file and examples in the help', async () => {
    let text = '';
    const program = buildProgram(new EverydayCli().context).configureOutput({ writeOut: chunk => (text += chunk) });

    await program.parseAsync(['help', 'new'], { from: 'user' });

    expect(text).toContain('[text...]');
    expect(text).toContain('--brief-file');
    expect(text).toContain('$ fac new Fix login timeout');
    expect(text).not.toContain('--brief <text>');
  });
});

describe('fac new --size', () => {
  it('records a given size', async () => {
    const cli = new EverydayCli();

    const output = await cli.run('new', '--size', 'small', '--no-start', 'Fix', 'typo');

    expect(cli.h.task('T-001').size).toEqual({ value: 'small', source: 'given' });
    expect(fs.readFileSync(cli.h.repo.paths.stateFile('T-001'), 'utf8')).toContain('value: small');
    expect(output).toContain('at stage intake, size small.');
  });

  it('leaves the task unsized and the confirmation unchanged without --size', async () => {
    const cli = new EverydayCli();

    const output = await cli.run('new', '--no-start', 'Fix', 'typo');

    expect(cli.h.task('T-001').size).toBeUndefined();
    expect(output).toMatch(/at stage intake\.$/m);
  });

  it('rejects an unknown size before creating anything', async () => {
    const cli = new EverydayCli();

    await expect(cli.run('new', '--size', 'huge', 'X')).rejects.toThrow(
      '--size must be small, medium or large, not "huge"'
    );

    expect(fs.existsSync(cli.h.repo.paths.taskDir('T-001'))).toBe(false);
  });
});

describe('fac new --brainstorm', () => {
  const ON = "Brainstorm mode on for T-001. It runs up to the workflow's brainstorm stop, then holds for a talk.";

  it('creates the task in the mode, also when it is held in the queue', async () => {
    const cli = new EverydayCli();

    const lines = (await cli.run('new', 'Rework billing', '--brainstorm', '--hold')).split('\n');

    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('Created T-001');
    expect(lines[1]).toBe(ON);
    expect(cli.h.task('T-001')).toMatchObject({ brainstorm: { untilStop: true }, hold: { source: 'cli' } });
  });

  it('shows the mode in fac status', async () => {
    const cli = new EverydayCli();
    await cli.run('new', 'Rework billing', '--brainstorm', '--hold');

    const json: unknown = JSON.parse(await cli.run('status', '--json'));

    expect(await cli.run('status', 'T-001')).toContain('(brainstorm)');
    expect(json).toMatchObject([{ task: { brainstorm: { untilStop: true } } }]);
  });

  it('is in the help, with an example', async () => {
    let text = '';
    const program = buildProgram(new EverydayCli().context).configureOutput({ writeOut: chunk => (text += chunk) });

    await program.parseAsync(['help', 'new'], { from: 'user' });

    expect(text).toContain('--brainstorm');
    expect(text).toContain('$ fac new Rework billing --brainstorm');
  });
});

describe('fac new --parent', () => {
  it('records --parent and adds no dependency', async () => {
    const cli = new EverydayCli();
    await cli.run('new', '--no-start', 'A');

    await cli.run('new', '--no-start', 'X', '--parent', 'T-001');

    expect(cli.h.task('T-002')).toMatchObject({ parent: 'T-001', dependsOn: [] });
    expect(fs.readFileSync(cli.h.repo.paths.stateFile('T-002'), 'utf8')).toMatch(/^parent: T-001$/m);
    expect(fs.readFileSync(cli.h.repo.paths.stateFile('T-001'), 'utf8')).not.toMatch(/^parent:/m);
  });

  it('records --parent and --after separately', async () => {
    const cli = new EverydayCli();
    await cli.run('new', '--no-start', 'A');
    await cli.run('new', '--no-start', 'B', '--parent', 'T-001');

    await cli.run('new', '--no-start', 'X', '--parent', 'T-001', '--after', 'T-002');

    expect(cli.h.task('T-003')).toMatchObject({ parent: 'T-001', dependsOn: ['T-002'] });
  });

  it('rejects an unknown parent before creating anything', async () => {
    const cli = new EverydayCli();
    const { paths } = cli.h.repo;
    const branches = cli.h.repo.git('branch');

    await expect(cli.run('new', 'X', '--parent', 'T-999')).rejects.toThrow(/^T-999 does not exist\.$/);

    expect(fs.existsSync(paths.taskDir('T-001'))).toBe(false);
    expect(fs.existsSync(paths.absolute(paths.relativeWorktree('T-001')))).toBe(false);
    expect(cli.h.repo.git('branch')).toBe(branches);
  });
});

describe('fac status parent and children', () => {
  async function splitTask(): Promise<EverydayCli> {
    const cli = new EverydayCli();
    await cli.run('new', '--no-start', 'Add', 'billing');
    await cli.run('new', '--no-start', 'Add', 'invoices', '--parent', 'T-001');
    await cli.run('new', '--no-start', 'Add', 'export', '--parent', 'T-001');

    return cli;
  }

  it('shows parent and children in the detail view', async () => {
    const cli = await splitTask();

    const parent = await cli.run('status', 'T-001');
    const child = await cli.run('status', 'T-002');

    expect(parent).toMatch(/^parent {5}-$/m);
    expect(parent).toMatch(/^children {3}T-002, T-003$/m);
    expect(child).toMatch(/^parent {5}T-001$/m);
    expect(child).toMatch(/^children {3}-$/m);
  });

  it('still shows the id of a deleted parent', async () => {
    const cli = await splitTask();
    cli.h.deleteFinished('T-001');

    expect(await cli.run('status')).toMatch(/^T-002\s/m);
    expect(await cli.run('status', 'T-002')).toMatch(/^parent {5}T-001$/m);
  });

  it('includes parent and children in --json', async () => {
    const cli = await splitTask();

    const all = JSON.parse(await cli.run('status', '--json')) as TaskView[];
    const parent = JSON.parse(await cli.run('status', 'T-001', '--json')) as TaskView[];
    const child = JSON.parse(await cli.run('status', 'T-002', '--json')) as TaskView[];

    expect(all.map(view => view.task.parent)).toEqual([undefined, 'T-001', 'T-001']);
    expect(all.map(view => view.children)).toEqual([['T-002', 'T-003'], [], []]);
    expect(parent).toEqual([all[0]]);
    expect(child).toEqual([all[1]]);
  });
});

describe('fac status size', () => {
  async function twoTasks(): Promise<EverydayCli> {
    const cli = new EverydayCli();
    await cli.run('new', '--size', 'small', '--no-start', 'Fix', 'typo');
    await cli.run('new', '--no-start', 'Add', 'login');

    return cli;
  }

  it('shows a SIZE column with - for unsized tasks', async () => {
    const cli = await twoTasks();

    const lines = (await cli.run('status')).split('\n');

    expect(lines[0]).toMatch(/^ID\s+SIZE\s+STAGE\s+STATUS\s+GATE\s+TITLE$/);
    expect(lines[1]).toMatch(/^T-001\s+small\s+intake\s/);
    expect(lines[2]).toMatch(/^T-002\s+-\s+intake\s/);
  });

  it('shows where the size came from in the detail view', async () => {
    const cli = await twoTasks();

    expect(await cli.run('status', 'T-001')).toContain('size       small (set by --size)');
    expect(await cli.run('status', 'T-002')).toContain('size       -');
  });

  it('includes the size in --json', async () => {
    const cli = await twoTasks();

    const views = JSON.parse(await cli.run('status', '--json')) as TaskView[];

    expect(views[0]?.task.size).toEqual({ value: 'small', source: 'given' });
    expect(views[1]?.task.size).toBeUndefined();
  });
});

describe('fac status scopes', () => {
  async function scopedCli(scopes: string[]): Promise<EverydayCli> {
    const cli = new EverydayCli();
    await cli.run('new', 'Scoped', '--no-start');
    await cli.run('new', 'Plain', '--no-start');
    cli.h.store.save({ ...cli.h.task('T-001'), scopes });

    return cli;
  }

  it('shows the scopes in json, detail and table', async () => {
    const cli = await scopedCli(['a', 'a/b', 'c']);

    const [header, scoped, plain] = (await cli.run('status')).split('\n').map(line => line.split(/\s{2,}/));
    const detail = (await cli.run('status', 'T-001')).split('\n');
    const json = JSON.parse(await cli.run('status', '--json')) as TaskView[];

    expect(header?.slice(-3)).toEqual(['GATE', 'SCOPES', 'TITLE']);
    expect(scoped?.slice(-2)).toEqual(['a, a/b +1', 'Scoped']);
    expect(plain?.slice(-2)).toEqual(['-', 'Plain']);
    expect(detail[detail.findIndex(line => line.startsWith('worktree ')) + 1]).toBe('scopes     a, a/b, c');
    expect(json.map(view => view.task.scopes)).toEqual([['a', 'a/b', 'c'], undefined]);
  });

  it('names two scopes without a count', async () => {
    const cli = await scopedCli(['a', 'a/b']);

    expect(await cli.run('status')).toMatch(/ {2}a, a\/b {2}Scoped$/m);
  });

  it('prints no scopes row or column without scopes', async () => {
    const cli = new EverydayCli();
    await cli.run('new', 'Plain', '--no-start');

    const output = [await cli.run('status'), await cli.run('status', 'T-001'), await cli.run('status', '--json')];

    expect(output.join('\n')).not.toMatch(/scopes/i);
  });
});

describe('fac status session', () => {
  it('shows the latest session name and id in the detail view', async () => {
    const cli = new EverydayCli();
    await cli.run('new', '--no-start', 'Fix', 'typo');
    cli.h.runner.enqueue({ turns: [{ text: 'Taken in.' }] }, { turns: [{ text: 'Built.' }] });
    await cli.h.drive('T-001');

    expect(await cli.run('status', 'T-001')).toContain('session    fac T-001 build (builder) (fake-session-2)');
  });

  it('shows - before any agent session exists', async () => {
    const cli = new EverydayCli();
    await cli.run('new', '--no-start', 'Fix', 'typo');

    expect(await cli.run('status', 'T-001')).toMatch(/^session {4}-$/m);
  });
});

describe('fac status --sort', () => {
  async function threeTasks(): Promise<EverydayCli> {
    const cli = new EverydayCli();
    await cli.run('new', '--no-start', 'zeta');
    await cli.run('new', '--no-start', 'Alpha');
    await cli.run('new', '--no-start', 'mid');

    return cli;
  }

  async function idsOf(cli: EverydayCli, ...args: string[]): Promise<string[]> {
    const lines = (await cli.run('status', ...args)).split('\n').slice(1);

    return lines.map(line => line.split(/\s+/)[0] ?? '');
  }

  it('lists tasks by task number with id, as with no sort', async () => {
    const cli = await threeTasks();

    expect(await idsOf(cli, '--sort', 'id')).toEqual(['T-001', 'T-002', 'T-003']);
    expect(await cli.run('status', '--sort', 'id')).toEqual(await cli.run('status'));
  });

  it('lists tasks by title, ignoring case', async () => {
    const cli = await threeTasks();

    expect(await idsOf(cli, '--sort', 'title')).toEqual(['T-002', 'T-003', 'T-001']);
  });

  it('lists tasks in status order, ties by id', async () => {
    const cli = await threeTasks();
    cli.h.store.save({ ...cli.h.task('T-001'), status: 'failed' });

    expect(await idsOf(cli, '--sort', 'status')).toEqual(['T-002', 'T-003', 'T-001']);
  });

  it('prints --json in the same order as the table', async () => {
    const cli = await threeTasks();

    const views = JSON.parse(await cli.run('status', '--sort', 'title', '--json')) as TaskView[];

    expect(views.map(view => view.task.id)).toEqual(await idsOf(cli, '--sort', 'title'));
  });

  it('rejects an unknown key and names the valid ones', async () => {
    const cli = await threeTasks();

    await expect(cli.run('status', '--sort', 'bogus')).rejects.toThrow(
      '--sort must be id, status or title, not "bogus"'
    );
  });
});

describe('fac status dependencies', () => {
  it('lists what the task waits for and which open tasks wait for it, after the gate', async () => {
    const cli = new EverydayCli();
    const first = cli.h.newTask('First').id;
    const second = cli.h.newTask('Second').id;
    const third = cli.h.newTask('Third').id;
    const fourth = cli.h.newTask('Fourth').id;
    cli.h.app.addDependency(third, second);
    cli.h.app.addDependency(third, first);
    cli.h.app.addDependency(fourth, first);

    const waiting = (await cli.run('status', third)).split('\n');
    const needed = (await cli.run('status', first)).split('\n');

    const gateRow = waiting.findIndex(line => line.startsWith('gate '));
    expect(waiting.slice(gateRow + 1, gateRow + 3)).toEqual([`waits for  ${second}, ${first}`, 'needed by  -']);
    expect(needed.slice(gateRow + 1, gateRow + 3)).toEqual(['waits for  -', `needed by  ${third}, ${fourth}`]);
  });

  it('leaves out a dependency that is done', async () => {
    const cli = new EverydayCli();
    const first = cli.h.newTask('First').id;
    const second = cli.h.newTask('Second').id;
    cli.h.app.addDependency(second, first);
    cli.h.store.save({ ...cli.h.task(first), status: 'done' });

    expect(await cli.run('status', second)).toContain('waits for  -\n');
    expect(await cli.run('status', first)).toContain('needed by  -\n');
  });
});

describe('fac status of a task that waits for a free slot', () => {
  it('says so in the STATUS column', async () => {
    const cli = new EverydayCli();
    const id = cli.h.newTask('Resumed').id;
    cli.h.store.save({ ...cli.h.task(id), status: 'failed' });
    cli.h.store.appendInbox(id, { type: 'resume', at: '2026-01-01T00:00:00.000Z' });

    expect(await cli.run('status')).toContain('failed (waits for a free slot)');
  });
});

describe('fac status of a task that waits for other tasks', () => {
  function waitingCli(): { cli: EverydayCli; first: string; second: string; waiting: string } {
    const cli = new EverydayCli();
    const [first = '', second = '', waiting = ''] = ['First', 'Second', 'Waiting'].map(t => cli.h.newTask(t).id);
    cli.h.app.addDependency(waiting, first);
    cli.h.app.addDependency(waiting, second);
    cli.h.store.save({ ...cli.h.task(waiting), status: 'awaiting_tasks' });

    return { cli, first, second, waiting };
  }

  it('lists the open dependencies in the STATUS column', async () => {
    const { cli, first, second } = waitingCli();

    expect(await cli.run('status')).toContain(`awaiting_tasks (${first}, ${second})`);

    cli.h.store.save({ ...cli.h.task(first), status: 'done' });
    expect(await cli.run('status')).toContain(`awaiting_tasks (${second})`);

    cli.h.store.save({ ...cli.h.task(second), status: 'done' });
    expect(await cli.run('status')).not.toContain('awaiting_tasks (');
  });

  it('marks a cancelled dependency in the detail view', async () => {
    const { cli, first, second, waiting } = waitingCli();
    cli.h.store.save({ ...cli.h.task(first), status: 'cancelled' });

    const detail = await cli.run('status', waiting);

    expect(detail).toContain('status     awaiting_tasks\n');
    expect(detail).toContain(`waits for  ${first} (cancelled), ${second}\n`);
    expect(detail).toContain('needs you  yes\n');
  });

  it('includes the ids in --json', async () => {
    const { cli, first, second, waiting } = waitingCli();
    cli.h.store.save({ ...cli.h.task(first), status: 'cancelled' });

    const [view] = JSON.parse(await cli.run('status', waiting, '--json')) as TaskView[];

    expect(view).toMatchObject({ waitsFor: [first, second], ended: { cancelled: [first], split: [] } });
  });
});

describe('fac status brief', () => {
  async function briefRow(f: BriefFixture): Promise<string | undefined> {
    const context = new RecordingCliContext(f.h.app);
    await buildProgram(context).parseAsync(['status', 'T-001'], { from: 'user' });

    return context.out[0]?.split('\n').find(line => line.startsWith('brief '));
  }

  it('shows how the brief update goes', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const rows = [await briefRow(f)];

    f.h.app.say(task.id, 'Support SSO too.');
    rows.push(await briefRow(f));

    f.h.runner.enqueue(
      BriefFixture.answer('Done.', {
        during: async () => {
          rows.push(await briefRow(f));
        },
      })
    );

    await f.h.app.updateBrief(task.id);
    rows.push(await briefRow(f));

    expect(rows).toEqual(['brief      -', 'brief      waiting', 'brief      updating', 'brief      idle']);
  });

  it('shows why the update failed', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.runner.enqueue({ turns: [{ text: 'Oops.' }], exitCode: 2 });

    await f.talk(task.id, 'Support SSO too.');

    expect(await briefRow(f)).toBe('brief      failed: the brief agent exited with code 2');
  });
});

describe('fac status', () => {
  async function statusOutput(h: DriverHarness, args: string[]): Promise<string> {
    const context = new RecordingCliContext(h.app);
    await buildProgram(context).parseAsync(['status', ...args], { from: 'user' });

    return context.out.join('\n');
  }

  it('shows the gate note in fac status', async () => {
    const h = GateFixture.harness({ gateNote: 'Approving ships.' });
    harnesses.push(h);
    const task = await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });

    const text = await statusOutput(h, [task.id]);
    const json: unknown = JSON.parse(await statusOutput(h, [task.id, '--json']));

    expect(text).toContain('note       Approving ships.');
    expect(json).toMatchObject([{ task: { note: 'Approving ships.' } }]);
  });

  it('shows the note of a stage that runs several personas', async () => {
    const h = TastingWorkflow.harness();
    const task = await TastingWorkflow.failedTask(h);

    const list = await statusOutput(h, []);
    const detail = await statusOutput(h, [task.id]);

    expect(list).toMatch(/^T-001\s+-\s+taste\s+failed\s/m);
    expect(detail).toContain('note       salt exited with code 2');
  });

  it('lists every run and session of the latest round', async () => {
    const h = TastingWorkflow.harness();
    const task = await TastingWorkflow.failedTask(h);

    const lines = (await statusOutput(h, [task.id])).split('\n');

    const tasted = task.runs.filter(run => run.stage === 'taste');
    expect(tasted).toHaveLength(3);

    expect(lines.filter(line => line.startsWith('last run '))).toEqual(
      tasted.map(run => `last run   taste (${run.persona}, ${run.runId})`)
    );

    expect(lines.filter(line => line.startsWith('session '))).toEqual([
      `session    ${tasted.map(run => `fac ${task.id} taste (${run.persona}) (${run.sessionId})`).join(', ')}`,
    ]);
  });

  it('names a scope run of the latest round by its label', async () => {
    const h = TastingWorkflow.harness();
    const failed = await TastingWorkflow.failedTask(h);
    const runs = failed.runs.map(run => (run.persona === 'heat' ? { ...run, scope: 'a/b' } : run));
    h.store.save({ ...failed, runs });

    const output = await statusOutput(h, [failed.id]);

    const heat = runs.find(run => run.scope === 'a/b');
    expect(output).toContain(`last run   taste (heat for a/b, ${heat?.runId})\n`);
    expect(output).toContain(`fac ${failed.id} taste (heat for a/b) (${heat?.sessionId})`);
  });

  it('names the agents at work', async () => {
    const h = TastingWorkflow.harness();
    const task = h.newTask();
    const started = new Rendezvous(3, 10_000);
    const shown = new Rendezvous(3, 10_000);
    let working = '';

    const during = async () => {
      await started.arrive();
      await shown.arrive();
    };

    const showStatus = async () => {
      await started.arrive();
      working = await statusOutput(h, [task.id]);
      await shown.arrive();
    };

    h.runner.enqueue(
      TastingWorkflow.cook(),
      ...TastingWorkflow.tasteRound({ salt: { during }, heat: { during: showStatus }, sour: { during } }),
      TastingWorkflow.serve()
    );

    await h.drive(task.id);

    expect(working).toMatch(/^driver {5}running\nagents {5}salt, heat, sour$/m);
    expect(await statusOutput(h, [task.id])).toMatch(/^agents {5}-$/m);
  });

  it('shows one last run without its persona for a stage with one agent', async () => {
    const cli = new EverydayCli();
    await cli.run('new', '--no-start', 'Fix', 'typo');
    const before = await cli.run('status', 'T-001');
    cli.h.runner.enqueue({ turns: [{ text: 'Taken in.' }] }, { turns: [{ text: 'Built.' }] });
    const done = await cli.h.drive('T-001');

    const after = await cli.run('status', 'T-001');

    expect(before).toMatch(/^last run {3}-$/m);
    expect(after).toContain(`last run   build (${done.runs.at(-1)?.runId})\n`);
  });
});

describe('fac status after a chat with a missing session', () => {
  it('keeps the earlier note and says that the message is held', async () => {
    const cli = new EverydayCli();
    await cli.run('new', '--no-start', 'Fix', 'typo');
    cli.h.runner.enqueue({ turns: [{ text: 'Taken in.' }] }, { turns: [{ text: 'crash' }], exitCode: 2 });
    await cli.h.drive('T-001');
    cli.h.app.say('T-001', 'why did you crash?');
    cli.h.runner.enqueue({ resumeFailure: 'session-missing', turns: [] });
    await cli.h.drive('T-001');

    const output = await cli.run('status', 'T-001');

    expect(output).toContain('builder exited with code 2');

    expect(output).toContain(
      heldMessagesNote({ stage: 'build', deliveryFailure: RESUME_FAILURE_REASONS['session-missing'] })
    );
  });
});

describe('fac web', () => {
  function helpText(args: string[]): Promise<string> {
    let text = '';
    const program = buildProgram(new EverydayCli().context).configureOutput({ writeOut: chunk => (text += chunk) });

    return program.parseAsync(args, { from: 'user' }).then(() => text);
  }

  it('documents --port, --no-open and examples, and is listed under Everyday', async () => {
    const help = await helpText(['help', 'web']);
    const top = await helpText(['help']);

    expect(help).toContain('Serve a read-only live dashboard of every task on 127.0.0.1');
    expect(help).toContain('--port <n>');
    expect(help).toContain('--no-open');
    expect(help).toContain('Examples:');
    expect(top.slice(top.indexOf('Everyday:'), top.indexOf('Steering:'))).toMatch(/^\s+web\b/m);
  });

  it('prints the URL of a new server with --no-open and serves until stopped', async () => {
    const cli = new EverydayCli();

    const running = cli.run('web', '--no-open');
    await cli.context.web.waiting;

    const [line] = cli.context.out;
    expect(line).toMatch(/^Dashboard: http:\/\/127\.0\.0\.1:[1-9]\d*\/$/);
    expect((await fetch(new URL('/api/tasks', line?.slice('Dashboard: '.length)))).status).toBe(200);
    expect(cli.context.web.opened).toEqual([]);
    cli.context.web.stop();
    await running;
  });

  it.each(['0', '70000', 'abc', '80.5'])('rejects --port %s', async raw => {
    const cli = new EverydayCli();

    await expect(cli.run('web', '--port', raw, '--no-open')).rejects.toThrow(
      `--port must be an integer from 1 to 65535, not "${raw}"`
    );
  });
});

/** A repo with one commit and no .factory/; init is real and the app opens only when a command asks for it. */
class InitCli {
  readonly context = new RecordingCliContext(() => this.open().app, {
    initRepo: force => ({ repoRoot: this.repo.root, ...initFactory(this.repo.paths, { force }) }),
  });
  readonly repo = TempRepo.createUninitialized({ ...NODE_REPO_FILES });
  get h(): DriverHarness {
    if (this.harness === undefined) {
      throw new Error('the app was never opened');
    }

    return this.harness;
  }

  private harness: DriverHarness | undefined;

  constructor() {
    harnesses.push(this);
  }

  async dispose(): Promise<void> {
    await this.harness?.dispose();
    this.repo.remove();
  }

  async run(...args: string[]): Promise<string> {
    await buildProgram(this.context).parseAsync(args, { from: 'user' });

    return this.context.out.join('\n');
  }

  private open(): DriverHarness {
    this.harness ??= DriverHarness.fromRepo(this.repo);

    return this.harness;
  }
}

describe('fac init', () => {
  it('names fac onboard in its Next line', async () => {
    const output = await new InitCli().run('init');

    expect(output).toContain(
      'Next: run `fac onboard` to tune .factory/ to this repo, or commit .factory/ and run `fac new "<title>"`.'
    );
  });

  it('inits, then starts onboarding under --onboard', async () => {
    const cli = new InitCli();

    const output = await cli.run('init', '--onboard');

    const [task] = cli.h.store.list();
    expect(output).toContain('  created  .factory/factory.yaml');
    expect(output).not.toContain('Next:');
    expect(output).toContain(`Created onboarding task ${task?.id} on ${task?.branch}.`);
    expect(output).toContain(`fac logs ${task?.id} -f`);
    expect(cli.h.starter.started).toEqual([task?.id]);
    expect(fs.existsSync(path.join(cli.repo.paths.taskDir(task?.id ?? ''), 'current', 'factory.yaml'))).toBe(true);
  });

  it('prints what init created before the no-commits error under --onboard', async () => {
    const cli = new InitCli();
    cli.repo.git('update-ref', '-d', 'refs/heads/main');

    await expect(cli.run('init', '--onboard')).rejects.toThrow(
      'This repo has no commits. Commit once, then start onboarding.'
    );

    expect(cli.context.out.join('\n')).toContain('  created  .factory/factory.yaml');
  });

  it('describes --onboard with an example in its help', async () => {
    let text = '';
    const program = buildProgram(new InitCli().context).configureOutput({ writeOut: chunk => (text += chunk) });

    await program.parseAsync(['help', 'init'], { from: 'user' });

    expect(text).toContain('--onboard');
    expect(text).toContain('Then start onboarding, as fac onboard does');
    expect(text).toContain('$ fac init --onboard');
  });
});

describe('fac status of a held task', () => {
  it('names the holder in the STATUS column and says what the task waits for in the note', async () => {
    const h = DriverHarness.create({
      workflow: { stages: [{ name: 'land', description: 'Land', run: 'true', waitForConflicts: true }] },
      personas: [],
    });

    harnesses.push(h);
    const conflicted = h.newTask('Conflicted');
    h.store.save({ ...conflicted, openConflict: { stage: 'land', since: h.at() } });
    const held = h.newTask('Held');
    h.store.save({ ...held, status: 'awaiting_tasks', heldSince: h.at() });
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['status'], { from: 'user' });
    await buildProgram(context).parseAsync(['status', held.id], { from: 'user' });

    const [table, detail] = context.out;
    expect(table).toContain(`awaiting_tasks (${conflicted.id})`);
    expect(detail).toContain(`note       waits for ${conflicted.id} to merge its conflict fix\n`);
  });
});

describe('fac status base branch', () => {
  const RUN_URL = 'https://github.com/acme/app/actions/runs/1';
  const WARNING = 'main fails its checks. Newest commit 2222222: no task found. Failed run: ci on 1111111.';

  const FAILURE = {
    run: { workflow: 'ci', commit: '1'.repeat(40), url: RUN_URL },
    newest: { commit: '2'.repeat(40), headBranches: [] },
  };

  function harness(branchChecks: BranchChecks): DriverHarness {
    const h = DriverHarness.create({
      workflow: { stages: [{ name: 'build', description: 'Build', run: 'true' }] },
      personas: [],
      branchChecks,
    });

    harnesses.push(h);

    return h;
  }

  async function status(h: DriverHarness, ...args: string[]): Promise<string> {
    const context = new RecordingCliContext(h.app);
    await buildProgram(context).parseAsync(['status', ...args], { from: 'user' });

    return context.out.join('\n');
  }

  it('prints the warning and the run after the table', async () => {
    const h = harness({ latestFailure: () => Promise.resolve(FAILURE) });
    h.newTask('Add login');

    const lines = (await status(h)).split('\n');

    expect(lines.slice(-4)).toEqual([expect.stringMatching(/^T-001 .*Add login$/), '', WARNING, RUN_URL]);
  });

  it('prints the warning when there are no tasks', async () => {
    const h = harness({ latestFailure: () => Promise.resolve(FAILURE) });

    expect(await status(h)).toBe(`No tasks yet. Create one with \`fac new <title>\`.\n\n${WARNING}\n${RUN_URL}`);
  });

  it('prints the table before it reads the checks', async () => {
    let outAtRead: string[] = [];

    const h = harness({
      latestFailure: () => {
        outAtRead = [...context.out];

        return Promise.resolve(undefined);
      },
    });

    const context = new RecordingCliContext(h.app);
    h.newTask('Add login');

    await buildProgram(context).parseAsync(['status'], { from: 'user' });

    expect(outAtRead.join('\n')).toContain('Add login');
    expect(context.out).toEqual(outAtRead);
  });

  it('does not read the checks for one task or for JSON', async () => {
    let reads = 0;

    const h = harness({
      latestFailure: () => {
        reads += 1;

        return Promise.resolve(FAILURE);
      },
    });

    h.newTask('Add login');

    const detail = await status(h, 'T-001');
    const json: unknown = JSON.parse(await status(h, '--json'));

    expect(detail).not.toContain(WARNING);
    expect(json).toEqual([expect.objectContaining({ task: expect.objectContaining({ id: 'T-001' }) as unknown })]);
    expect(reads).toBe(0);
  });

  it('prints the table when gh is not on PATH', async () => {
    const launcher = new NodeProcessLauncher({ environment: processEnvironment() });
    const h = harness(new GhBranchChecks({ launcher, env: { PATH: '' } }));
    h.newTask('Add login');

    expect(await status(h)).toMatch(/Add login$/);
  });
});
