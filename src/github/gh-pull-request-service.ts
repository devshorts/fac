import type { Readable } from 'node:stream';

import type { ProcessLauncher } from '../process/process-launcher.js';

import { errorMessage, FactoryError } from '../engine/errors.js';
import {
  isPullRequestState,
  PULL_REQUEST_STATES,
  type PullRequest,
  type PullRequestService,
} from './pull-request-service.js';

const PR_NUMBER_AND_STATE = new RegExp(`^(\\d+) (${PULL_REQUEST_STATES.join('|')})$`);

export interface GhPullRequestServiceDeps {
  launcher: ProcessLauncher;
  /** Merged over the launcher's environment. */
  env?: Record<string, string>;
}

interface GhResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Talks to GitHub through the gh CLI. find asks `gh pr view <branch>` and numberFor reads the number from it; a spawn
 * error, a non-zero exit or unexpected output -> undefined. close and setTitle throw a FactoryError naming the gh
 * command instead.
 */
export class GhPullRequestService implements PullRequestService {
  constructor(private readonly deps: GhPullRequestServiceDeps) {}

  async close(input: { number: number; comment: string; cwd: string }): Promise<void> {
    await this.ghOrThrow(['pr', 'close', String(input.number)], ['--comment', input.comment], input.cwd);
  }

  async find(input: { branch: string; cwd: string }): Promise<PullRequest | undefined> {
    try {
      const args = ['pr', 'view', input.branch, '--json', 'number,state', '--jq', '"\\(.number) \\(.state)"'];
      const result = await this.gh(args, input.cwd);
      const match = result.exitCode === 0 ? PR_NUMBER_AND_STATE.exec(result.stdout.trim()) : null;
      const [, number, state] = match ?? [];

      return number !== undefined && state !== undefined && isPullRequestState(state)
        ? { number: Number(number), state }
        : undefined;
    } catch {
      return undefined;
    }
  }

  async numberFor(input: { branch: string; cwd: string }): Promise<number | undefined> {
    return (await this.find(input))?.number;
  }

  async setTitle(input: { number: number; title: string; cwd: string }): Promise<void> {
    await this.ghOrThrow(['pr', 'edit', String(input.number)], ['--title', input.title], input.cwd);
  }

  private async gh(args: string[], cwd: string): Promise<GhResult> {
    const child = this.deps.launcher.spawn('gh', args, { cwd, env: this.deps.env ?? {} });
    child.stdin.end();

    const [stdout, stderr, exitCode] = await Promise.all([readAll(child.stdout), readAll(child.stderr), child.exited]);

    return { exitCode, stdout, stderr };
  }

  /** Runs `gh <command> <options>`; its errors name the command and leave out the options. */
  private async ghOrThrow(command: readonly string[], options: readonly string[], cwd: string): Promise<void> {
    const failed = (reason: string) => new FactoryError(`gh ${command.join(' ')} failed: ${reason}`);
    let result: GhResult;
    try {
      result = await this.gh([...command, ...options], cwd);
    } catch (error) {
      throw failed(errorMessage(error));
    }

    if (result.exitCode !== 0) {
      throw failed(result.stderr.trim() || `exit code ${result.exitCode}`);
    }
  }
}

async function readAll(stream: Readable): Promise<string> {
  let text = '';

  for await (const chunk of stream) {
    text += String(chunk);
  }

  return text;
}
