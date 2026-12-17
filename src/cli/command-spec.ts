import { type Command, Option } from 'commander';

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
  /** The option may repeat; its values collect into a string[] read with Invocation.optionList. */
  readonly repeatable?: true;
  /** Accepted but left out of help. */
  readonly hidden?: true;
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
  /** Registered below this command, e.g. `fac queue move`; each carries its own help and examples. */
  readonly subcommands?: readonly CommandSpec[];
}

/** Parsed arguments and options of one command invocation. */
export class Invocation {
  constructor(
    private readonly args: readonly unknown[],
    private readonly options: Readonly<Record<string, unknown>>
  ) {}

  static of(command: Command): Invocation {
    return new Invocation(command.processedArgs, command.opts());
  }

  flag(name: string): boolean {
    return this.options[name] === true;
  }

  /** The option is on the command line, with or without a value. */
  isGiven(name: string): boolean {
    return this.flag(name) || this.optionText(name) !== undefined || this.optionList(name).length > 0;
  }

  optionalText(index: number): string | undefined {
    const value = this.args[index];
    if (Array.isArray(value)) {
      return value.join(' ');
    }

    return typeof value === 'string' ? value : undefined;
  }

  /** Values of a repeatable option, in the order given; [] when absent. */
  optionList(name: string): string[] {
    return stringsOf(this.options[name]);
  }

  optionText(name: string): string | undefined {
    const value = this.options[name];

    return typeof value === 'string' ? value : undefined;
  }

  text(index: number): string {
    const value = this.optionalText(index);
    if (value === undefined || value.length === 0) {
      throw new FactoryError(`Missing argument ${index + 1}.`);
    }

    return value;
  }

  /** Values of a variadic argument, in the order given; [] when absent. */
  textList(index: number): string[] {
    return stringsOf(this.args[index]);
  }
}

export function formatExamples(examples: readonly ExampleSpec[]): string {
  const body = examples.map(example => `  $ ${example.run}\n      ${example.explain}`).join('\n');

  return `\nExamples:\n${body}\n`;
}

export function addOptions(command: Command, options: readonly OptionSpec[]): void {
  for (const spec of options) {
    const option = new Option(spec.flags, spec.description).hideHelp(spec.hidden === true);
    if (spec.repeatable === true) {
      option.default([]).argParser(collect);
    }
    command.addOption(option);
  }
}

export function registerCommand(program: Command, spec: CommandSpec): Command {
  const command = program.command(spec.name).description(spec.description).helpGroup(`${spec.group}:`);

  for (const argument of spec.arguments ?? []) {
    command.argument(argument.syntax, argument.description);
  }

  addOptions(command, spec.options ?? []);
  command.addHelpText('after', formatExamples(spec.examples));

  command.action(async () => {
    await spec.action(Invocation.of(command));
  });

  for (const subcommand of spec.subcommands ?? []) {
    registerCommand(command, subcommand);
  }

  return command;
}

/** The strings of a list, in order; [] for a value that is not a list. */
function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}
