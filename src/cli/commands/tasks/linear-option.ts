import { Option } from 'commander';

import type { CliContext } from '../../cli-context.js';
import type { Invocation, OptionSpec } from '../../command-spec.js';

import { FactoryError } from '../../../engine/errors.js';
import { createTaskFromCli, SCHEDULING_OPTIONS } from './new-task-command.js';

/** The root options that create a task from a Linear ticket. The hidden ones exist to be refused by name. */
export const LINEAR_OPTIONS: readonly OptionSpec[] = [
  {
    flags: '--linear <ticket>',
    description: 'Create a task from a Linear ticket, e.g. ENG-123, and queue it; reads the key in LINEAR_API_KEY',
  },
  ...SCHEDULING_OPTIONS.map(option => ({ ...option, description: `With --linear: ${option.description}` })),
  { flags: '--brief <text>', description: 'Not for --linear; the ticket gives the brief', hidden: true },
  { flags: '--brief-file <path>', description: 'Not for --linear; the ticket gives the brief', hidden: true },
];

export async function createTaskFromLinear(context: CliContext, invocation: Invocation): Promise<void> {
  if (invocation.isGiven('brief') || invocation.isGiven('briefFile')) {
    throw new FactoryError('--linear takes the brief from the ticket; leave out --brief and --brief-file.');
  }

  await createTaskFromCli(context, invocation, async () => {
    const { ref, title, description } = await context.linearTickets.read(invocation.optionText('linear') ?? '');

    return { title, brief: description, ticket: ref };
  });
}

/** Throws FactoryError when an option of LINEAR_OPTIONS is given without --linear. */
export function requireLinear(invocation: Invocation): void {
  const option = firstGiven(invocation);
  if (option !== undefined && !invocation.isGiven('linear')) {
    throw new FactoryError(`${option} needs --linear <ticket>.`);
  }
}

/** Throws FactoryError when any option of LINEAR_OPTIONS stands before a command. */
export function rejectBeforeCommand(invocation: Invocation, command: string): void {
  const option = firstGiven(invocation);
  if (option !== undefined) {
    throw new FactoryError(`${option} does not go with the command ${command}.`);
  }
}

/** The first of LINEAR_OPTIONS on the command line, e.g. "--hold". */
function firstGiven(invocation: Invocation): string | undefined {
  return LINEAR_OPTIONS.map(({ flags }) => new Option(flags)).find(option => {
    const name = option.attributeName();

    // A --no-x option is true until it is given.
    return option.negate ? !invocation.flag(name) : invocation.isGiven(name);
  })?.long;
}
