import path from 'node:path';

import { buildPrBody } from '../github/pr-body.js';
import { readPrBodySources } from '../github/pr-body-sources.js';
import type { CliContext } from './cli-context.js';
import type { CommandSpec } from './command-spec.js';

export function internalCommands(context: CliContext): CommandSpec[] {
  return [driveCommand(context), prBodyCommand(context)];
}

function driveCommand(context: CliContext): CommandSpec {
  return {
    name: 'drive',
    description: 'Run stages for a task in this process until it rests (fac starts this for you in the background)',
    group: 'Internal',
    arguments: [{ syntax: '<id>', description: 'Task id, e.g. T-001' }],
    examples: [
      { run: 'fac drive T-001', explain: 'Drive in the foreground to debug a stage; Ctrl-C kills the run and pauses' },
      { run: 'fac drive T-002', explain: 'Start a task that was created with `fac new ... --no-start`' },
    ],
    action: async (invocation) => {
      const app = await context.openApp();
      const id = invocation.text(0);
      const { task, startFailure } = await app.drive(id);
      context.io.out(`${id} is ${task.status}${task.note ? `: ${task.note}` : ''}`);
      if (startFailure !== undefined) context.io.err(`Could not start the next queued task: ${startFailure}`);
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
    action: async (invocation) => {
      const app = await context.openApp();
      const taskId = app.getTask(invocation.text(0)).task.id;
      const taskDir = app.paths.taskDir(taskId);
      const taskFolder = path.relative(app.paths.repoRoot, taskDir).split(path.sep).join('/');

      const sources = readPrBodySources({ taskDir, taskId, taskFolder });
      context.io.out(buildPrBody({ taskId, taskFolder, ...sources }));
    },
  };
}
