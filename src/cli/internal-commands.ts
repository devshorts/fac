import type { CliContext } from './cli-context.js';
import type { CommandSpec } from './command-spec.js';

export function internalCommands(context: CliContext): CommandSpec[] {
  return [driveCommand(context)];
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
