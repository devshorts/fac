import { afterEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import { RecordingCliContext } from '../testing/recording-cli-context.js';
import { buildProgram } from './program.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

/** A DriverHarness plus a CLI context over its app. */
class QueueCli {
  readonly h = DriverHarness.create({
    workflow: { maxParallel: 3, stages: [{ name: 'build', description: 'Build', persona: 'builder', gate: 'human' }] },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });
  readonly context = new RecordingCliContext(this.h.app);

  constructor() {
    harnesses.push(this.h);
  }

  /** Creates held tasks titled by the given names. */
  held(...titles: string[]): string[] {
    return titles.map(title => this.h.newTask(title).id);
  }

  async order(): Promise<string[]> {
    const output = await this.run('queue');

    return [...output.matchAll(/^\d+\. (T-\d+)/gm)].map(match => match[1] ?? '');
  }

  async rejection(...args: string[]): Promise<FactoryError> {
    try {
      await this.run(...args);
    } catch (error) {
      if (error instanceof FactoryError) {
        return error;
      }
      throw error;
    }

    throw new Error('expected a FactoryError');
  }

  async run(...args: string[]): Promise<string> {
    this.context.out.splice(0);
    await buildProgram(this.context).parseAsync(args, { from: 'user' });

    return this.context.out.join('\n');
  }
}

describe('fac queue', () => {
  it('lists legacy tasks in id order', async () => {
    const cli = new QueueCli();
    cli.held('First', 'Second', 'Third');

    for (const id of ['T-003', 'T-001', 'T-002']) {
      const { queueRank: _rank, hold: _hold, ...legacy } = cli.h.task(id);
      cli.h.store.save(legacy);
    }

    expect(await cli.order()).toEqual(['T-001', 'T-002', 'T-003']);
  });

  it('prints the agents at work and a numbered queue with markers', async () => {
    const cli = new QueueCli();
    cli.held('Add dark mode toggle', 'Split the stats view');
    await cli.run('queue', 'after', 'T-002', 'T-001');
    await cli.run('queue', 'hold', 'T-002', '--reason', 'waits for design', '--source', 'skill');

    const output = await cli.run('queue');

    expect(output.split('\n')).toEqual([
      '0 of 3 agents at work.',
      '1. T-001  Add dark mode toggle  [held by cli]',
      '2. T-002  Split the stats view  [waits for T-001] [held by skill: waits for design]',
    ]);
  });

  it('says when the queue is empty', async () => {
    const cli = new QueueCli();

    expect(await cli.run('queue')).toBe('0 of 3 agents at work.\nQueue is empty.');
  });
});

describe('fac queue move', () => {
  it('moves a task to the top and before another task', async () => {
    const cli = new QueueCli();
    cli.held('First', 'Second', 'Third');

    expect(await cli.run('queue', 'move', 'T-003', '--top')).toBe('Moved T-003 to 1 of 3.');
    expect(await cli.order()).toEqual(['T-003', 'T-001', 'T-002']);

    await cli.run('queue', 'move', 'T-002', '--before', 'T-003');
    expect(await cli.order()).toEqual(['T-002', 'T-003', 'T-001']);

    await cli.run('queue', 'move', 'T-002', '--after', 'T-001');
    await cli.run('queue', 'move', 'T-001', '--up');
    expect(await cli.order()).toEqual(['T-001', 'T-003', 'T-002']);

    await cli.run('queue', 'move', 'T-003', '--down');
    expect(await cli.order()).toEqual(['T-001', 'T-002', 'T-003']);

    await cli.run('queue', 'move', 'T-001', '--bottom');
    expect(await cli.order()).toEqual(['T-002', 'T-003', 'T-001']);
  });

  it('rejects a started task with a one-line message', async () => {
    const cli = new QueueCli();
    const [started] = cli.held('Started', 'Queued');
    const task = cli.h.task(started ?? '');
    cli.h.store.save({ ...task, runs: [EngineFixtures.run({ stage: 'build', startedAt: cli.h.at() })] });

    const error = await cli.rejection('queue', 'move', task.id, '--top');

    expect(error.message).toBe(`${task.id} has started; only queued tasks can change.`);
    expect(error.message).not.toContain('\n');
  });

  it.each([[[]], [['--up', '--top']]])('rejects %j: exactly one move flag', async flags => {
    const cli = new QueueCli();
    cli.held('First');

    const error = await cli.rejection('queue', 'move', 'T-001', ...flags);

    expect(error.message).toBe('Pass exactly one of --up, --down, --top, --bottom, --before, --after.');
  });
});

describe('fac queue after', () => {
  it('adds a dependency and rejects unknown ids and cycles', async () => {
    const cli = new QueueCli();
    cli.held('First', 'Second');

    expect(await cli.run('queue', 'after', 'T-002', 'T-001')).toBe('T-002 now waits for T-001.');
    expect((await cli.rejection('queue', 'after', 'T-002', 'T-009')).message).toBe('T-009 does not exist.');

    expect((await cli.rejection('queue', 'after', 'T-001', 'T-002')).message).toBe(
      'T-001 -> T-002 -> T-001 would form a cycle.'
    );
  });
});

describe('fac queue hold and release', () => {
  it('holds with a reason and source, and release starts the task when a slot is free', async () => {
    const cli = new QueueCli();
    cli.held('First');

    expect(await cli.run('queue', 'hold', 'T-001', '--reason', 'waits for design', '--source', 'skill')).toBe(
      'Held T-001.'
    );

    expect(cli.h.task('T-001').hold).toEqual({ source: 'skill', reason: 'waits for design' });

    expect(await cli.run('queue', 'release', 'T-001')).toBe('Released T-001.\nStarted T-001.');
    expect(cli.h.starter.started).toEqual(['T-001']);
  });

  it('rejects an unknown source', async () => {
    const cli = new QueueCli();
    cli.held('First');

    const error = await cli.rejection('queue', 'hold', 'T-001', '--source', 'robot');

    expect(error.message).toBe('--source must be cli or skill, not "robot".');
  });
});

describe('fac new and the queue', () => {
  it('starts a new task when a slot is free', async () => {
    const cli = new QueueCli();

    const output = await cli.run('new', 'Add', 'export');

    expect(output).toContain('Driver started; watch with `fac` or `fac logs T-001 -f`.');
    expect(cli.h.starter.started).toEqual(['T-001']);
  });

  it('queues a task that waits for another task', async () => {
    const cli = new QueueCli();
    cli.held('First');

    const output = await cli.run('new', 'X', '--after', 'T-001');

    expect(output).toContain('Queued at position 2; waits for T-001.');
    expect(cli.h.starter.started).not.toContain('T-002');
    expect(await cli.run('queue')).toContain('2. T-002  X  [waits for T-001]');
  });

  it('records every --after dependency', async () => {
    const cli = new QueueCli();
    cli.held('First', 'Second');

    await cli.run('new', 'X', '--after', 'T-001', '--after', 'T-002');

    expect(cli.h.task('T-003').dependsOn).toEqual(['T-001', 'T-002']);
  });

  it.each([['--hold'], ['--no-start']])('%s queues the task held', async flag => {
    const cli = new QueueCli();

    const output = await cli.run('new', 'Spike', flag);

    expect(output).toContain(
      'Queued at position 1, held; run `fac queue release T-001` or `fac resume T-001` to start it.'
    );

    expect(cli.h.task('T-001').hold).toEqual({ source: 'cli' });
    expect(cli.h.starter.started).toEqual([]);
  });
});
