import type { Command } from 'commander';

import { FactoryError } from '../engine/errors.js';
import type { CommandSpec } from './command-spec.js';

/** An explicit `help` command, so it carries examples and rejects unknown names like every other command. */
export function helpCommand(program: Command): CommandSpec {
  return {
    name: 'help',
    description: 'Show help for fac or one command, with examples',
    group: 'Inspect',
    arguments: [{ syntax: '[command]', description: 'Command to explain; omit for the overview' }],
    examples: [
      { run: 'fac help', explain: 'List every command and how fac works' },
      { run: 'fac help reply', explain: 'Arguments, options and examples for one command' },
    ],
    action: (invocation) => {
      const name = invocation.optionalText(0);
      const target = name === undefined ? program : findCommand(program, name);
      target.configureOutput(program.configureOutput());
      target.outputHelp();
    },
  };
}

function findCommand(program: Command, name: string): Command {
  const command = program.commands.find((candidate) => candidate.name() === name);
  if (command === undefined) {
    throw new FactoryError(`Unknown command "${name}". Run \`fac help\` for the list of commands.`);
  }
  return command;
}
