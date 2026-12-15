import fs from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { RecordingCliContext } from '../testing/recording-cli-context.js';
import { buildProgram } from './program.js';

const harnesses: DriverHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach((created) => created.dispose());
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

    await expect(cli.run('new', '--size', 'huge', 'X')).rejects.toThrow('--size must be small, medium or large, not "huge"');
    expect(fs.existsSync(cli.h.repo.paths.taskDir('T-001'))).toBe(false);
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
});

describe('fac web', () => {
  function helpText(args: string[]): Promise<string> {
    let text = '';
    const program = buildProgram(new EverydayCli().context).configureOutput({ writeOut: (chunk) => (text += chunk) });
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

  it.each(['0', '70000', 'abc', '80.5'])('rejects --port %s', async (raw) => {
    const cli = new EverydayCli();

    await expect(cli.run('web', '--port', raw, '--no-open')).rejects.toThrow(
      `--port must be an integer from 1 to 65535, not "${raw}"`,
    );
  });
});
