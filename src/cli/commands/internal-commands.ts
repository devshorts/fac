import type { CliContext } from '../cli-context.js';
import type { CommandSpec } from '../command-spec.js';

import { briefUpdateResult } from '../output/brief-chat-text.js';
import { gitCommand } from './inspect/git-command.js';
import { checkScopesCommand } from './setup/check-scopes-command.js';
import { publishBoardsCommand } from './setup/publish-boards-command.js';

export function internalCommands(context: CliContext): CommandSpec[] {
  return [
    driveCommand(context),
    updateBriefCommand(context),
    gitCommand(context),
    prBodyCommand(context),
    linkStackCommand(context),
    queuePartsCommand(context),
    checkScopesCommand(context),
    publishBoardsCommand(context),
  ];
}

function driveCommand(context: CliContext): CommandSpec {
  return {
    name: 'drive',
    description: 'Run stages for a task in this process until it rests (fac starts this for you in the background)',
    group: 'Internal',
    arguments: [{ syntax: '<id>', description: 'Task id, e.g. T-001' }],
    options: [
      {
        flags: '--if-slot-free',
        description:
          'Leave without running when maxParallel other tasks are at work; fac passes this in the background',
      },
    ],
    examples: [
      { run: 'fac drive T-001', explain: 'Drive in the foreground to debug a stage; Ctrl-C kills the run and pauses' },
      { run: 'fac drive T-002', explain: 'Start a task that was created with `fac new ... --no-start`' },
      { run: 'fac drive T-003 --if-slot-free', explain: 'Run only when fewer than maxParallel tasks are at work' },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const id = invocation.text(0);
      const mode = invocation.flag('ifSlotFree') ? 'if-slot-free' : 'at-once';
      const { task, startFailure } = await app.drive(id, { mode });
      context.io.out(`${id} is ${task.status}${task.note ? `: ${task.note}` : ''}`);
      if (startFailure !== undefined) {
        context.io.err(`Could not start the next queued task: ${startFailure}`);
      }
      await app.startWhenReleased(id);
    },
  };
}

function updateBriefCommand(context: CliContext): CommandSpec {
  return {
    name: 'update-brief',
    description:
      "Run the agent that updates a queued task's brief from your messages (fac say starts this for you in the background)",
    group: 'Internal',
    arguments: [{ syntax: '<id>', description: 'Task id, e.g. T-001' }],
    examples: [
      {
        run: 'fac update-brief T-001',
        explain: 'Retry in the foreground when no agent read your message; the task stays queued',
      },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const id = invocation.text(0);
      await app.updateBrief(id);
      context.io.out(briefUpdateResult(id, app.getTask(id).briefChat));
    },
  };
}

function prBodyCommand(context: CliContext): CommandSpec {
  return {
    name: 'pr-body',
    description: 'Print the pull request body the pr stage posts for a task',
    group: 'Internal',
    arguments: [{ syntax: '<id>', description: 'Task id, e.g. T-001' }],
    examples: [
      { run: 'fac pr-body T-001', explain: 'Print the body the pr stage would post' },
      { run: 'fac pr-body T-001 > body.md', explain: 'Save it to edit by hand' },
    ],
    action: async invocation => {
      const app = await context.openApp();
      context.io.out(app.prBody(invocation.text(0)));
    },
  };
}

function linkStackCommand(context: CliContext): CommandSpec {
  return {
    name: 'link-stack',
    description: 'Link the pull requests of a split task as a GitHub stack (the pr stage runs this)',
    group: 'Internal',
    arguments: [{ syntax: '<id>', description: 'Task id, e.g. T-002; any task of the stack' }],
    examples: [
      {
        run: 'fac link-stack T-002',
        explain: 'Link the stack again, e.g. after `gh extension install github/gh-stack`',
      },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const report = await app.linkStack(invocation.text(0));
      if (report.kind === 'notStacked') {
        return;
      }

      if (report.kind === 'linked') {
        context.io.out(`Linked ${report.numbers.map(number => `#${number}`).join(', ')} as a stack.`);
        if (report.output !== '') {
          context.io.out(report.output);
        }
      } else {
        context.io.err(`The stack was not linked: ${report.reason}`);
      }

      report.problems.forEach(problem => {
        context.io.err(problem);
      });
    },
  };
}

function queuePartsCommand(context: CliContext): CommandSpec {
  return {
    name: 'queue-parts',
    description: 'Queue part files of a task folder as tasks that run one after another (the merge stage runs this)',
    group: 'Internal',
    arguments: [
      { syntax: '<id>', description: 'Task id, e.g. T-001' },
      { syntax: '<file...>', description: 'Files in the task folder, in order; empty and missing ones are skipped' },
    ],
    examples: [
      {
        run: 'fac queue-parts T-001 part-2.md part-3.md',
        explain: 'Make a task of each file; part 2 waits for T-001, part 3 for part 2',
      },
    ],
    action: async invocation => {
      const app = await context.openApp();

      app
        .queueParts(invocation.text(0), invocation.textList(1))
        .forEach(({ file, taskId, after, created, moveFailure, startFailure }) => {
          context.io.out(created ? `Queued ${file} as ${taskId}, after ${after}.` : `${file} is already ${taskId}.`);
          if (startFailure !== undefined) {
            context.io.err(`${taskId} is queued, but starting queued tasks failed: ${startFailure}`);
          }
          if (moveFailure !== undefined) {
            context.io.err(`${taskId} stays at the bottom of the queue: ${moveFailure}`);
          }
        });
    },
  };
}
