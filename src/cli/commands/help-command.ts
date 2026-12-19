import type { Command } from 'commander';

import type { CommandSpec } from '../command-spec.js';

import { FactoryError } from '../../engine/errors.js';

/** An explicit `help` command, so it carries examples and rejects unknown names like every other command. */
export function helpCommand(program: Command): CommandSpec {
  return {
    name: 'help',
    description: 'Show help for fac or one command, with examples',
    group: 'Inspect',
    arguments: [
      { syntax: '[command...]', description: 'Command to explain, with its subcommand if any; omit for the overview' },
    ],
    examples: [
      { run: 'fac help', explain: 'List every command and how fac works' },
      { run: 'fac help reply', explain: 'Arguments, options and examples for one command' },
      { run: 'fac help queue move', explain: 'Help for a subcommand' },
    ],
    action: invocation => {
      const names = (invocation.optionalText(0) ?? '').split(' ').filter(name => name.length > 0);
      const target = names.reduce(findCommand, program);
      target.configureOutput(program.configureOutput());
      target.outputHelp();
    },
  };
}

function findCommand(parent: Command, name: string): Command {
  const command = parent.commands.find(candidate => candidate.name() === name);
  if (command === undefined) {
    throw new FactoryError(`Unknown command "${name}". Run \`fac help\` for the list of commands.`);
  }

  return command;
}
