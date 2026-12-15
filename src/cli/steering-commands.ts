import type { FactoryAppApi } from '../engine/engine-contracts.js';
import { FactoryError } from '../engine/errors.js';
import type { CliContext } from './cli-context.js';
import type { ArgumentSpec, CommandSpec, ExampleSpec, Invocation } from './command-spec.js';
import { answerCommand, artifactCommand } from './gate-commands.js';

const ID_ARGUMENT: ArgumentSpec = { syntax: '<id>', description: 'Task id, e.g. T-001' };
const TEXT_ARGUMENT: ArgumentSpec = { syntax: '<text...>', description: 'Message text; quotes are optional' };

interface SimpleSteer {
  name: string;
  description: string;
  arguments: readonly ArgumentSpec[];
  examples: readonly [ExampleSpec, ...ExampleSpec[]];
  apply(app: FactoryAppApi, invocation: Invocation): string;
}

const SIMPLE_STEERS: readonly SimpleSteer[] = [
  {
    name: 'approve',
    description: 'Approve the gate the task is waiting on and continue to the next stage',
    arguments: [ID_ARGUMENT],
    examples: [{ run: 'fac approve T-001', explain: 'Accept the plan (or design) and move on' }],
    apply: (app, invocation) => {
      app.approve(invocation.text(0));
      return `Approved ${invocation.text(0)}.`;
    },
  },
  {
    name: 'reply',
    description: 'Answer a gate with feedback; the stage re-runs with your text instead of advancing',
    arguments: [ID_ARGUMENT, TEXT_ARGUMENT],
    examples: [
      { run: 'fac reply T-001 Use the existing session store, not a new table', explain: 'Ask for a revision' },
    ],
    apply: (app, invocation) => {
      app.reply(invocation.text(0), invocation.text(1));
      return `Replied to ${invocation.text(0)}; the stage will revise.`;
    },
  },
  {
    name: 'say',
    description: 'Send a message to the running agent (or the current stage\'s last session when idle) without changing state',
    arguments: [ID_ARGUMENT, TEXT_ARGUMENT],
    examples: [{ run: 'fac say T-001 Also cover the empty-list case', explain: 'Steer the agent mid-run' }],
    apply: (app, invocation) => {
      app.say(invocation.text(0), invocation.text(1));
      return `Sent to ${invocation.text(0)}.`;
    },
  },
  {
    name: 'pause',
    description: 'Pause after the current agent turn; the stage re-runs on resume',
    arguments: [ID_ARGUMENT],
    examples: [{ run: 'fac pause T-001', explain: 'Let the current turn finish, then hold' }],
    apply: (app, invocation) => {
      app.pause(invocation.text(0));
      return `Pausing ${invocation.text(0)} after the current turn.`;
    },
  },
  {
    name: 'stop',
    description: 'Kill the running stage now; the task becomes paused',
    arguments: [ID_ARGUMENT],
    examples: [{ run: 'fac stop T-001', explain: 'Stop a run that is going the wrong way' }],
    apply: (app, invocation) => {
      app.stop(invocation.text(0));
      return `Stopping ${invocation.text(0)}.`;
    },
  },
  {
    name: 'resume',
    description: 'Start a task created with --no-start, restart one whose driver died, or continue a paused, blocked or failed task from its current stage',
    arguments: [ID_ARGUMENT],
    examples: [
      { run: 'fac resume T-001', explain: 'Pick up where the task left off' },
      { run: 'fac resume T-002', explain: 'Start a task created with fac new --no-start' },
    ],
    apply: (app, invocation) => {
      const id = invocation.text(0);
      const wasReady = app.getTask(id).task.status === 'ready';
      app.resume(id);
      return wasReady ? `Started ${id}.` : `Resumed ${id}.`;
    },
  },
];

export function steeringCommands(context: CliContext): CommandSpec[] {
  const steers = SIMPLE_STEERS.flatMap((steer) => {
    const command = simpleCommand(context, steer);
    return steer.name === 'reply' ? [command, answerCommand(context)] : [command];
  });
  return [...steers, artifactCommand(context), cleanCommand(context), openCommand(context)];
}

function simpleCommand(context: CliContext, steer: SimpleSteer): CommandSpec {
  return {
    name: steer.name,
    description: steer.description,
    group: 'Steering',
    arguments: steer.arguments,
    examples: steer.examples,
    action: async (invocation) => {
      const app = await context.openApp();
      context.io.out(steer.apply(app, invocation));
    },
  };
}

function cleanCommand(context: CliContext): CommandSpec {
  return {
    name: 'clean',
    description: 'Remove the task worktree (the branch is kept); refuses while a driver runs',
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    options: [{ flags: '--force', description: 'Remove even when the worktree has uncommitted changes' }],
    examples: [
      { run: 'fac clean T-001', explain: 'Free the worktree of a finished or abandoned task' },
      { run: 'fac clean T-001 --force', explain: 'Discard uncommitted changes too' },
    ],
    action: async (invocation) => {
      const app = await context.openApp();
      app.clean(invocation.text(0), { force: invocation.flag('force') });
      context.io.out(`Removed the worktree of ${invocation.text(0)}.`);
    },
  };
}

function openCommand(context: CliContext): CommandSpec {
  return {
    name: 'open',
    description: 'Resume the latest agent session interactively (claude or agy) in the task worktree',
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    examples: [{ run: 'fac open T-001', explain: 'Talk to the agent directly; pause or stop the task first' }],
    action: async (invocation) => {
      const app = await context.openApp();
      const id = invocation.text(0);
      if (app.getTask(id).driverAlive) {
        throw new FactoryError(`${id} has a running driver; run \`fac pause ${id}\` or \`fac stop ${id}\` first.`);
      }
      const target = app.resumeTarget(id);
      if (target === undefined) {
        throw new FactoryError(`${id} has no agent session yet.`);
      }
      context.io.out(`Opening ${target.sessionName}`);
      context.exit(context.runInteractive(target));
    },
  };
}
