import type { FactoryAppApi, SplitReport } from '../../../engine/engine-contracts.js';
import type { CliContext } from '../../cli-context.js';
import type { ArgumentSpec, CommandSpec, ExampleSpec, Invocation, OptionSpec } from '../../command-spec.js';

import { FactoryError } from '../../../engine/errors.js';
import { brainstormMessage } from '../../../views/brainstorm-text.js';
import { sentMessage } from '../../../views/sent-message.js';
import { resumedText, withStartOutcome } from '../../../views/start-outcome.js';
import { answerCommand, artifactCommand } from '../gates/gate-commands.js';
import { requestSource, SOURCE_OPTION } from './request-source.js';

const ID_ARGUMENT: ArgumentSpec = { syntax: '<id>', description: 'Task id, e.g. T-001' };
const TITLE_ARGUMENT: ArgumentSpec = { syntax: '<title...>', description: 'New title; quotes are optional' };
const TEXT_ARGUMENT: ArgumentSpec = { syntax: '<text...>', description: 'Message text; quotes are optional' };

interface SimpleSteer {
  name: string;
  description: string;
  arguments: readonly ArgumentSpec[];
  options?: readonly OptionSpec[];
  examples: readonly [ExampleSpec, ...ExampleSpec[]];
  apply(app: FactoryAppApi, invocation: Invocation): string;
}

const SIMPLE_STEERS: readonly SimpleSteer[] = [
  {
    name: 'approve',
    description:
      'Approve the gate the task is waiting on and continue to the next stage; at a path-rule hold, accept the listed files and run the held stage',
    arguments: [ID_ARGUMENT],
    options: [SOURCE_OPTION],
    examples: [
      { run: 'fac approve T-001', explain: 'Accept the plan (or design) and move on' },
      { run: 'fac approve T-001 --source skill', explain: 'Approve from a Claude session' },
    ],
    apply: (app, invocation) => {
      const outcome = app.approve(invocation.text(0), requestSource(invocation));

      return withStartOutcome(`Approved ${invocation.text(0)}.`, outcome);
    },
  },
  {
    name: 'split',
    description:
      'Accept the split a task proposes at its gate: create one task per part in its place in the queue, and end the ' +
      'task; `fac approve` builds it whole instead',
    arguments: [ID_ARGUMENT],
    options: [SOURCE_OPTION],
    examples: [
      { run: 'fac split T-001', explain: 'Create the tasks the plan proposes; none is created when one fails' },
      { run: 'fac split T-001 --source skill', explain: 'Accept the split from a Claude session' },
    ],
    apply: (app, invocation) => splitText(app.split(invocation.text(0), requestSource(invocation))),
  },
  {
    name: 'reply',
    description:
      "Answer a gate with feedback; the stage re-runs with your text instead of advancing (at a path-rule hold, the task goes back to the stage's onFail)",
    arguments: [ID_ARGUMENT, TEXT_ARGUMENT],
    options: [SOURCE_OPTION],
    examples: [
      { run: 'fac reply T-001 Use the existing session store, not a new table', explain: 'Ask for a revision' },
      { run: 'fac reply T-001 "Use Redis." --source skill', explain: 'Reply from a Claude session' },
    ],
    apply: (app, invocation) => {
      const outcome = app.reply(invocation.text(0), invocation.text(1), requestSource(invocation));

      return withStartOutcome(`Replied to ${invocation.text(0)}.`, outcome);
    },
  },
  {
    name: 'say',
    description:
      "Send a message to the running agent (or the current stage's last session when idle) without changing state; " +
      'before a task starts, an agent updates its brief from the message',
    arguments: [ID_ARGUMENT, TEXT_ARGUMENT],
    examples: [
      { run: 'fac say T-001 Also cover the empty-list case', explain: 'Steer the agent mid-run' },
      {
        run: 'fac say T-001 What changes if I pick the second option?',
        explain: 'Ask about a gate; the gate stays open',
      },
      { run: 'fac say T-002 Support SSO too', explain: 'Update the brief of a queued task; it keeps its place' },
    ],
    apply: (app, invocation) => {
      const id = invocation.text(0);
      const { task } = app.getTask(id);
      const target = app.say(id, invocation.text(1));

      return target === 'brief'
        ? `Sent to ${id}; an agent is updating its brief.\nRead the reply: fac logs ${id} -f`
        : sentMessage(task);
    },
  },
  {
    name: 'brainstorm',
    description:
      'Hold a task at its stage while you talk with its agent through `fac say`; a running task finishes its current ' +
      "turn first, and one that has not started holds at the workflow's brainstorm stop. A held task uses no slot. " +
      'With --off the task goes on',
    arguments: [ID_ARGUMENT],
    options: [
      {
        flags: '--off',
        description: 'End the brainstorm; the stage runs once more if you talked, then the task goes on',
      },
    ],
    examples: [
      { run: 'fac brainstorm T-001', explain: 'Hold the task once the current turn is over' },
      {
        run: 'fac say T-001 What would it take to drop the new table?',
        explain: 'Talk with its agent; the task stays held',
      },
      { run: 'fac brainstorm T-001 --off', explain: 'Go on with what you agreed' },
    ],
    apply: (app, invocation) => {
      const { task } = app.getTask(invocation.text(0));
      const on = !invocation.flag('off');
      app.setBrainstorm(task.id, on);

      return brainstormMessage(task, on);
    },
  },
  {
    name: 'pause',
    description: 'Pause after the current agent turn; the stage re-runs on resume',
    arguments: [ID_ARGUMENT],
    options: [{ flags: '--reason <text>', description: 'Why the task is paused, recorded in its note' }, SOURCE_OPTION],
    examples: [
      { run: 'fac pause T-001', explain: 'Let the current turn finish, then hold' },
      {
        run: 'fac pause T-001 --reason "waits for T-011" --source skill',
        explain: 'Pause from a Claude session and say why; prefer fac queue after for ordering',
      },
    ],
    apply: (app, invocation) => {
      const reason = invocation.optionText('reason');

      app.pause(invocation.text(0), {
        source: requestSource(invocation),
        ...(reason === undefined ? {} : { reason }),
      });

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
];

function splitText({ taskId, created, unfinished, worktreeKept }: SplitReport): string {
  const tasks = created.map(({ taskId: id, title, dependsOn }) => {
    const waits = dependsOn.length === 0 ? '' : ` (waits for ${dependsOn.join(', ')})`;

    return `${id} ${title}${waits}`;
  });

  const kept =
    worktreeKept === undefined
      ? []
      : [
          `Kept the worktree of ${taskId}: ${worktreeKept}. Remove it with \`fac clean ${taskId}\`; ` +
            'commit its changes first, or add --force to discard them.',
        ];

  return [`Split ${taskId} into ${created.length} tasks:`, ...tasks, ...unfinished, ...kept].join('\n');
}

export function steeringCommands(context: CliContext): CommandSpec[] {
  const steers = SIMPLE_STEERS.flatMap(steer => {
    const command = simpleCommand(context, steer);

    return steer.name === 'reply' ? [command, answerCommand(context)] : [command];
  });

  return [
    ...steers,
    resumeCommand(context),
    forceRunCommand(context),
    artifactCommand(context),
    renameCommand(context),
    cleanCommand(context),
    cancelCommand(context),
    doneCommand(context),
    deleteCommand(context),
    openCommand(context),
  ];
}

function simpleCommand(context: CliContext, steer: SimpleSteer): CommandSpec {
  return {
    name: steer.name,
    description: steer.description,
    group: 'Steering',
    arguments: steer.arguments,
    ...(steer.options === undefined ? {} : { options: steer.options }),
    examples: steer.examples,
    action: async invocation => {
      const app = await context.openApp();
      context.io.out(steer.apply(app, invocation));
    },
  };
}

function resumeCommand(context: CliContext): CommandSpec {
  return {
    name: 'resume',
    description:
      'Continue a paused, blocked or failed task from its current stage, or from an earlier stage with --from, restart ' +
      'one whose driver died, or release the hold of a queued one. The task starts once a slot is free and its turn comes',
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    options: [
      {
        flags: '--from <stage>',
        description:
          'Send a paused, blocked or failed task back to this stage (the current one or an earlier one); ' +
          'the last failure goes into its first prompt',
      },
    ],
    examples: [
      { run: 'fac resume T-001', explain: 'Pick up where the task left off, once a slot is free' },
      {
        run: 'fac resume T-002',
        explain: 'Let a held task start when its turn comes; it keeps its place in the queue',
      },
      {
        run: 'fac resume T-003 --from build',
        explain: 'Send a task blocked at pr back to build with the conflict output',
      },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const id = invocation.text(0);
      const from = invocation.optionText('from');
      const { task } = app.getTask(id);
      const outcome = app.resume(id, from === undefined ? {} : { from });

      context.io.out(
        from === undefined ? resumedText(task, outcome) : withStartOutcome(`Resumed ${id} from ${from}.`, outcome)
      );
    },
  };
}

function forceRunCommand(context: CliContext): CommandSpec {
  return {
    name: 'force-run',
    description:
      'Start a task at once although maxParallel tasks are at work or other tasks are ahead of it: a queued or held ' +
      'one, one that waits for a slot, a paused, blocked or failed one, or one whose driver died. No other command ' +
      'does; fac resume waits its turn',
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    options: [
      {
        flags: '--ignore-dependencies',
        description:
          'Start a queued task although a task it depends on is not done; ' +
          'it still waits before a stage with waitForDependencies',
      },
    ],
    examples: [
      { run: 'fac force-run T-002', explain: 'Start an urgent task now, ahead of the queue' },
      {
        run: 'fac force-run T-002 --ignore-dependencies',
        explain: 'Start a queued task before the tasks it waits for are done',
      },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const id = invocation.text(0);
      app.forceRun(id, { ignoreDependencies: invocation.flag('ignoreDependencies') });
      context.io.out(`Started ${id}, ignoring maxParallel and the queue order.`);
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
    action: async invocation => {
      const app = await context.openApp();
      app.clean(invocation.text(0), { force: invocation.flag('force') });
      context.io.out(`Removed the worktree of ${invocation.text(0)}.`);
    },
  };
}

function cancelCommand(context: CliContext): CommandSpec {
  return {
    name: 'cancel',
    description:
      'End a task you no longer want: stop its driver, mark it cancelled, drop it from the queue and its dependents, remove the worktree and branch, close its PR and delete the remote branch',
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    options: [
      { flags: '--reason <text>', description: 'Why the task is cancelled, recorded in its note and the PR comment' },
      SOURCE_OPTION,
    ],
    examples: [
      { run: 'fac cancel T-001', explain: 'Cancel a task; uncommitted and unmerged work in it is discarded' },
      {
        run: 'fac cancel T-001 --reason "dup of T-010" --source skill',
        explain: 'Cancel from a Claude session and say why',
      },
      { run: 'fac cancel T-001', explain: 'Run again to retry a step that failed, e.g. closing the PR while offline' },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const id = invocation.text(0);
      const reason = invocation.optionText('reason');

      const report = await app.cancel(id, {
        source: requestSource(invocation),
        ...(reason === undefined ? {} : { reason }),
      });

      report.steps.forEach(step => {
        context.io.out(`${step.step}: ${step.detail}`);
      });

      context.io.out(`Cancelled ${id}.`);
      if (report.failed) {
        context.exit(1);
      }
    },
  };
}

function doneCommand(context: CliContext): CommandSpec {
  return {
    name: 'done',
    description:
      'End a task as done because it needs no change: skip its remaining stages, then remove the worktree and branch; ' +
      'nothing is pushed. Refuses while a driver runs, and when the task has an open PR, commits or uncommitted changes',
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    options: [
      {
        flags: '--reason <text>',
        description: 'Why no change is needed (required), recorded in its note and the decisions log',
      },
      SOURCE_OPTION,
    ],
    examples: [
      {
        run: 'fac done T-001 --reason "works as designed"',
        explain: 'End a task that turned out to need no change; pause or stop it first',
      },
      {
        run: 'fac done T-001 --reason "already fixed by T-010" --source skill',
        explain: 'End it from a Claude session and say why',
      },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const id = invocation.text(0);

      await app.done(id, { source: requestSource(invocation), reason: invocation.optionText('reason') ?? '' });

      context.io.out(`Ending ${id} as done; its driver removes the worktree and branch.`);
    },
  };
}

function renameCommand(context: CliContext): CommandSpec {
  return {
    name: 'rename',
    description:
      "Change a task's title in any status, also while its agent works, and the title of its open PR; the id, branch, " +
      'worktree, task folder and queue place stay',
    group: 'Steering',
    arguments: [ID_ARGUMENT, TITLE_ARGUMENT],
    examples: [
      { run: 'fac rename T-001 Add dark mode to settings', explain: 'Give the task a new title' },
      {
        run: 'fac rename T-001 Add dark mode to settings',
        explain: 'Run again to retry the PR title when gh failed, e.g. while offline',
      },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const { taskId, title, pullRequest } = await app.rename(invocation.text(0), invocation.optionalText(1) ?? '');
      context.io.out(`Renamed ${taskId}: ${title}`);

      if (pullRequest?.outcome === 'renamed') {
        context.io.out(`Renamed PR #${pullRequest.number}.`);
      }
      if (pullRequest?.outcome === 'failed') {
        context.io.err(`${pullRequest.reason}. Run the same command again to retry.`);
        context.exit(1);
      }
    },
  };
}

function deleteCommand(context: CliContext): CommandSpec {
  return {
    name: 'delete',
    description:
      'Remove the folder of a cancelled, done or split task (.factory/tasks/<id>/); its history goes with it. Refuses a cancelled task that a started task still waits for',
    group: 'Steering',
    arguments: [ID_ARGUMENT],
    examples: [
      { run: 'fac delete T-001', explain: 'Forget a cancelled task entirely' },
      { run: 'fac cancel T-001 && fac delete T-001', explain: 'Cancel a task, then remove its folder' },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const id = invocation.text(0);
      const { keptBranch } = app.deleteTask(id);
      context.io.out(`Deleted ${app.paths.relativeTaskDir(id)}/.`);
      if (keptBranch !== undefined) {
        context.io.out(`Kept branch ${keptBranch}; remove it with \`git branch -D ${keptBranch}\`.`);
      }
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
    action: async invocation => {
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
