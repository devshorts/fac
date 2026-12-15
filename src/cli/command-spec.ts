import type { Command } from 'commander';

import { FactoryError } from '../engine/errors.js';

export const HELP_GROUPS = ['Everyday', 'Steering', 'Inspect', 'Internal'] as const;
export type HelpGroup = (typeof HELP_GROUPS)[number];

export interface ArgumentSpec {
  /** Commander syntax, e.g. "<id>" or "<text...>". */
  readonly syntax: string;
  readonly description: string;
}

export interface OptionSpec {
  /** Commander flags, e.g. "-f, --follow" or "--brief <text>". */
  readonly flags: string;
  readonly description: string;
}

export interface ExampleSpec {
  readonly run: string;
  readonly explain: string;
}

/** A command cannot be registered without a description and at least one example, so help never goes missing. */
export interface CommandSpec {
  readonly name: string;
  readonly description: string;
  readonly group: HelpGroup;
  readonly arguments?: readonly ArgumentSpec[];
  readonly options?: readonly OptionSpec[];
  readonly examples: readonly [ExampleSpec, ...ExampleSpec[]];
  readonly action: (invocation: Invocation) => Promise<void> | void;
}

/** Parsed arguments and options of one command invocation. */
export class Invocation {
  constructor(
    private readonly args: readonly unknown[],
    private readonly options: Readonly<Record<string, unknown>>,
  ) {}

  static of(command: Command): Invocation {
    return new Invocation(command.processedArgs, command.opts());
  }

  text(index: number): string {
    const value = this.optionalText(index);
    if (value === undefined || value.length === 0) {
      throw new FactoryError(`Missing argument ${index + 1}.`);
    }
    return value;
  }

  optionalText(index: number): string | undefined {
    const value = this.args[index];
    if (Array.isArray(value)) {
      return value.join(' ');
    }
    return typeof value === 'string' ? value : undefined;
  }

  flag(name: string): boolean {
    return this.options[name] === true;
  }

  optionText(name: string): string | undefined {
    const value = this.options[name];
    return typeof value === 'string' ? value : undefined;
  }
}

export function formatExamples(examples: readonly ExampleSpec[]): string {
  const body = examples.map((example) => `  $ ${example.run}\n      ${example.explain}`).join('\n');
  return `\nExamples:\n${body}\n`;
}

export function registerCommand(program: Command, spec: CommandSpec): Command {
  const command = program.command(spec.name).description(spec.description).helpGroup(`${spec.group}:`);
  for (const argument of spec.arguments ?? []) {
    command.argument(argument.syntax, argument.description);
  }
  for (const option of spec.options ?? []) {
    command.option(option.flags, option.description);
  }
  command.addHelpText('after', formatExamples(spec.examples));
  command.action(async () => {
    await spec.action(Invocation.of(command));
  });
  return command;
}
