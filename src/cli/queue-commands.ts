import type { FactoryAppApi, QueuedTaskView } from '../engine/engine-contracts.js';
import { FactoryError } from '../engine/errors.js';
import type { QueueMove } from '../queue/task-queue.js';
import type { HoldSource } from '../tasks/task-state.js';
import { queueMarkers } from '../views/task-labels.js';
import type { CliContext } from './cli-context.js';
import type { ArgumentSpec, CommandSpec, Invocation, OptionSpec } from './command-spec.js';

const ID_ARGUMENT: ArgumentSpec = { syntax: '<id>', description: 'Queued task id, e.g. T-005' };

export const SOURCE_OPTION: OptionSpec = {
  flags: '--source <source>',
  description: 'Who asks: cli (default) or skill for a Claude session',
};

const REQUEST_SOURCES: readonly HoldSource[] = ['cli', 'skill'];

/** The --source value of a hold or pause; the TUI and the queue set their own sources. */
export function requestSource(invocation: Invocation): HoldSource {
  const value = invocation.optionText('source') ?? 'cli';
  const source = REQUEST_SOURCES.find((candidate) => candidate === value);
  if (source === undefined) {
    throw new FactoryError(`--source must be ${REQUEST_SOURCES.join(' or ')}, not "${value}".`);
  }
  return source;
}

export function queueCommand(context: CliContext): CommandSpec {
  return {
    name: 'queue',
    description: 'List unstarted tasks in the order fac will start them',
    group: 'Steering',
    examples: [
      { run: 'fac queue', explain: 'Show the queue, numbered, with what each task waits for' },
      { run: 'fac help queue move', explain: 'Help for one queue subcommand' },
    ],
    action: async () => {
      const app = await context.openApp();
      formatQueue(app).forEach((line) => context.io.out(line));
    },
    subcommands: [moveCommand(context), afterCommand(context), holdCommand(context), releaseCommand(context)],
  };
}

function formatQueue(app: FactoryAppApi): string[] {
  const atWork = app.listTasks().filter((view) => view.driverAlive).length;
  const summary = `${atWork} of ${app.config.workflow.maxParallel} agents at work.`;
  const queue = app.queue();
  if (queue.length === 0) return [summary, 'Queue is empty.'];
  return [summary, ...queue.map(formatQueueRow)];
}

function formatQueueRow(entry: QueuedTaskView): string {
  const markers = queueMarkers(entry).map((marker) => `[${marker}]`);
  const { task } = entry.view;
  const suffix = markers.length === 0 ? '' : `  ${markers.join(' ')}`;
  return `${entry.position}. ${task.id}  ${task.title}${suffix}`;
}

interface QueueWriteResult {
  readonly message: string;
  /** Ids the start policy started after the write. */
  readonly started: readonly string[];
}

/** Runs a queue write, then prints its result and one line per task the start policy started. */
async function queueWrite(context: CliContext, write: (app: FactoryAppApi) => QueueWriteResult): Promise<void> {
  const app = await context.openApp();
  const result = write(app);
  context.io.out(result.message);
  result.started.forEach((id) => context.io.out(`Started ${id}.`));
}

const MOVE_FLAGS = ['up', 'down', 'top', 'bottom', 'before', 'after'] as const;

function parseMove(invocation: Invocation): QueueMove {
  const given = MOVE_FLAGS.filter((flag) => invocation.flag(flag) || invocation.optionText(flag) !== undefined);
  const [flag] = given;
  if (given.length !== 1 || flag === undefined) {
    throw new FactoryError(`Pass exactly one of ${MOVE_FLAGS.map((name) => `--${name}`).join(', ')}.`);
  }
  if (flag === 'before' || flag === 'after') {
    return { kind: flag, targetId: invocation.optionText(flag) ?? '' };
  }
  return { kind: flag };
}

function moveCommand(context: CliContext): CommandSpec {
  return {
    name: 'move',
    description: "Change a queued task's place in the queue",
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    options: [
      { flags: '--up', description: 'Move one place up' },
      { flags: '--down', description: 'Move one place down' },
      { flags: '--top', description: 'Move to the top' },
      { flags: '--bottom', description: 'Move to the bottom' },
      { flags: '--before <id>', description: 'Place directly above this queued task' },
      { flags: '--after <id>', description: 'Place directly below this queued task' },
    ],
    examples: [
      { run: 'fac queue move T-005 --top', explain: 'Start T-005 next' },
      { run: 'fac queue move T-005 --before T-003', explain: 'Put T-005 directly above T-003' },
      { run: 'fac queue move T-005 --after T-003', explain: 'Put T-005 directly below T-003' },
      { run: 'fac queue move T-005 --up', explain: 'Swap T-005 with the task above it' },
      { run: 'fac queue move T-005 --down', explain: 'Swap T-005 with the task below it' },
      { run: 'fac queue move T-005 --bottom', explain: 'Start T-005 last' },
    ],
    action: (invocation) =>
      queueWrite(context, (app) => {
        const id = invocation.text(0);
        const started = app.moveQueued(id, parseMove(invocation));
        const queue = app.queue();
        const entry = queue.find((candidate) => candidate.view.task.id === id);
        const message = entry === undefined ? `Moved ${id}.` : `Moved ${id} to ${entry.position} of ${queue.length}.`;
        return { message, started };
      }),
  };
}

function afterCommand(context: CliContext): CommandSpec {
  return {
    name: 'after',
    description: 'Make a queued task wait until another task is done',
    group: 'Steering',
    arguments: [ID_ARGUMENT, { syntax: '<dep>', description: 'Task id it waits for, e.g. T-008' }],
    examples: [{ run: 'fac queue after T-012 T-008', explain: 'T-012 starts only once T-008 is done (merged)' }],
    action: (invocation) =>
      queueWrite(context, (app) => {
        const started = app.addDependency(invocation.text(0), invocation.text(1));
        return { message: `${invocation.text(0)} now waits for ${invocation.text(1)}.`, started };
      }),
  };
}

function holdCommand(context: CliContext): CommandSpec {
  return {
    name: 'hold',
    description: 'Keep a queued task from starting until you release it',
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    options: [{ flags: '--reason <text>', description: 'Why the task is held, shown in the queue' }, SOURCE_OPTION],
    examples: [
      { run: 'fac queue hold T-014', explain: 'Hold T-014' },
      {
        run: 'fac queue hold T-014 --reason "waits for design" --source skill',
        explain: 'Hold from a Claude session and say why',
      },
    ],
    action: (invocation) =>
      queueWrite(context, (app) => {
        const reason = invocation.optionText('reason')?.trim();
        const source = requestSource(invocation);
        const hold = reason === undefined || reason === '' ? { source } : { source, reason };
        return { message: `Held ${invocation.text(0)}.`, started: app.setHold(invocation.text(0), hold) };
      }),
  };
}

function releaseCommand(context: CliContext): CommandSpec {
  return {
    name: 'release',
    description: 'Let a held task start when its turn comes',
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    examples: [{ run: 'fac queue release T-014', explain: 'T-014 starts when a slot is free and its turn comes' }],
    action: (invocation) =>
      queueWrite(context, (app) => {
        return { message: `Released ${invocation.text(0)}.`, started: app.setHold(invocation.text(0), undefined) };
      }),
  };
}
