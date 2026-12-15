import { FactoryError } from '../engine/errors.js';

export class GitError extends FactoryError {
  constructor(
    readonly args: readonly string[],
    readonly stderr: string,
  ) {
    super(`git ${args.join(' ')} failed: ${stderr.trim() || 'no output'}`);
  }
}
