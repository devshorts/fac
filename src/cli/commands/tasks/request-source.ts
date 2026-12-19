import type { z } from 'zod';

import type { Invocation, OptionSpec } from '../../command-spec.js';

import { FactoryError } from '../../../engine/errors.js';
import { HoldSourceSchema } from '../../../tasks/task-state.js';

const RequestSourceSchema = HoldSourceSchema.extract(['cli', 'skill']);
export type RequestSource = z.infer<typeof RequestSourceSchema>;

export const SOURCE_OPTION: OptionSpec = {
  flags: '--source <source>',
  description: 'Who asks: cli (default) or skill for a Claude session',
};

/** The --source value of a CLI request; the TUI and the queue set their own sources. */
export function requestSource(invocation: Invocation): RequestSource {
  const value = invocation.optionText('source') ?? 'cli';
  const parsed = RequestSourceSchema.safeParse(value);
  if (!parsed.success) {
    throw new FactoryError(`--source must be ${RequestSourceSchema.options.join(' or ')}, not "${value}".`);
  }

  return parsed.data;
}
