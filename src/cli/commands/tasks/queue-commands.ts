import type { FactoryAppApi, QueuedTaskView, TaskView } from '../../../engine/engine-contracts.js';
import type { QueueMove } from '../../../queue/task-queue.js';
import type { CliContext } from '../../cli-context.js';
import type { ArgumentSpec, CommandSpec, Invocation } from '../../command-spec.js';

import { FactoryError } from '../../../engine/errors.js';
import { nextDependencyWait } from '../../../engine/tasks/queue/dependency-wait.js';
import { configForTask } from '../../../engine/workflow/task-workflow.js';
import { isWaitingInQueue } from '../../../queue/task-queue.js';
import { holdOf } from '../../../tasks/task-state.js';
import { dependencyWaitLabel, queueMarkers } from '../../../views/task-labels.js';
import { findQueued } from '../../../views/task-order.js';
import { requestSource, SOURCE_OPTION } from './request-source.js';

const ID_ARGUMENT: ArgumentSpec = { syntax: '<id>', description: 'Queued task id, e.g. T-005' };

export function queueCommand(context: CliContext): CommandSpec {
  return {
    name: 'queue',
    description:
      'List unstarted tasks in the order fac will start them, then started tasks that wait for a free slot or for other tasks',
    group: 'Steering',
    examples: [
      {
        run: 'fac queue',
        explain: 'Show the queue, numbered, with what each task waits for, then the started tasks that wait',
      },
      { run: 'fac help queue move', explain: 'Help for one queue subcommand' },
    ],
    action: async () => {
      const app = await context.openApp();

      formatQueue(app).forEach(line => {
        context.io.out(line);
      });
    },
    subcommands: [moveCommand(context), afterCommand(context), holdCommand(context), releaseCommand(context)],
  };
}

function formatQueue(app: FactoryAppApi): string[] {
  const views = app.listTasks();
  const atWork = views.filter(view => view.driverAlive).length;
  const summary = `${atWork} of ${app.config.workflow.maxParallel} tasks at work.`;
  const queue = app.queue();
  const rows = queue.length === 0 ? ['Queue is empty.'] : queue.map(formatQueueRow);

  return [
    summary,
    ...rows,
    ...waitingSection(
      'Started, waiting for a free slot:',
      views.filter(view => view.waitsForSlot)
    ),
    ...waitingSection(
      'Started, waiting for other tasks:',
      views.filter(view => view.task.status === 'awaiting_tasks')
    ),
  ];
}

/** The tasks under their heading; [] when there are none. */
function waitingSection(heading: string, waiting: readonly TaskView[]): string[] {
  return waiting.length === 0 ? [] : [heading, ...waiting.map(formatWaitingRow)];
}

function formatWaitingRow(view: TaskView): string {
  const { id, stage, title } = view.task;
  const label = dependencyWaitLabel(view);
  const wait = label === undefined ? '' : `; ${label}`;

  return `${id}  ${title}  [at ${stage}${wait}]`;
}

function formatQueueRow(entry: QueuedTaskView): string {
  const markers = queueMarkers(entry).map(marker => `[${marker}]`);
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

  result.started.forEach(id => {
    context.io.out(`Started ${id}.`);
  });
}

const MOVE_FLAGS = ['up', 'down', 'top', 'bottom', 'before', 'after'] as const;

function parseMove(invocation: Invocation): QueueMove {
  const given = MOVE_FLAGS.filter(flag => invocation.isGiven(flag));
  const [flag] = given;
  if (given.length !== 1 || flag === undefined) {
    throw new FactoryError(`Pass exactly one of ${MOVE_FLAGS.map(name => `--${name}`).join(', ')}.`);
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
    action: invocation =>
      queueWrite(context, app => {
        const id = invocation.text(0);
        const started = app.moveQueued(id, parseMove(invocation));
        const queue = app.queue();
        const entry = findQueued(queue, id);
        const message = entry === undefined ? `Moved ${id}.` : `Moved ${id} to ${entry.position} of ${queue.length}.`;

        return { message, started };
      }),
  };
}

interface DependencyChange {
  readonly id: string;
  readonly dependencyId: string;
}

function addDependency(app: FactoryAppApi, { id, dependencyId }: DependencyChange): QueueWriteResult {
  // Read before the write, which may itself start the task.
  const entry = findQueued(app.queue(), id);
  const isWaiting = entry !== undefined && isWaitingInQueue(entry.view);
  const started = app.addDependency(id, dependencyId);
  const suffix = isWaiting ? '' : `; it has already started, so it ${startedTaskPlan(app, id)}`;

  return { message: `${id} now waits for ${dependencyId}${suffix}.`, started };
}

/** What a started task does about its dependencies: 'waits before "land"', or 'keeps going' when no stage waits. */
function startedTaskPlan(app: FactoryAppApi, id: string): string {
  const { task } = app.getTask(id);
  const stage = nextDependencyWait(configForTask(app.config, task).workflow, task);

  return stage === undefined ? 'keeps going' : `waits before "${stage}"`;
}

function removeDependency(app: FactoryAppApi, { id, dependencyId }: DependencyChange): QueueWriteResult {
  const started = app.removeDependency(id, dependencyId);

  return { message: `${id} no longer waits for ${dependencyId}.`, started };
}

function afterCommand(context: CliContext): CommandSpec {
  return {
    name: 'after',
    description: 'Make a task wait until another task is done, or stop waiting with --remove',
    group: 'Steering',
    arguments: [
      { syntax: '<id>', description: 'Task id, started or not, e.g. T-012' },
      { syntax: '<dep>', description: 'Task id it waits for, e.g. T-008' },
    ],
    options: [{ flags: '--remove', description: 'Remove this dependency instead of adding it' }],
    examples: [
      {
        run: 'fac queue after T-012 T-008',
        explain:
          'T-012 starts only once T-008 is done (merged); ' +
          'if it has started, it waits before its next stage with waitForDependencies',
      },
      { run: 'fac queue after T-012 T-008 --remove', explain: 'T-012 no longer waits for T-008' },
    ],
    action: invocation =>
      queueWrite(context, app => {
        const change = { id: invocation.text(0), dependencyId: invocation.text(1) };

        return invocation.flag('remove') ? removeDependency(app, change) : addDependency(app, change);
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
    action: invocation =>
      queueWrite(context, app => {
        const hold = holdOf(requestSource(invocation), invocation.optionText('reason'));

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
    action: invocation =>
      queueWrite(context, app => ({
        message: `Released ${invocation.text(0)}.`,
        started: app.setHold(invocation.text(0), undefined),
      })),
  };
}
