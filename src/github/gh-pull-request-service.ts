import type { Readable } from 'node:stream';

import type { GitService } from '../git/git-service.js';
import type { ProcessLauncher } from '../process/process-launcher.js';

import { errorMessage, FactoryError } from '../engine/errors.js';
import {
  isPullRequestState,
  PULL_REQUEST_STATES,
  type PullRequest,
  type PullRequestService,
} from './pull-request-service.js';

const PR_NUMBER_AND_STATE = new RegExp(`^(\\d+) (${PULL_REQUEST_STATES.join('|')})$`);

/** gh 2.100 prints this, followed by the quoted branch, and exits 1 when the branch has no pull request. */
const NO_PULL_REQUEST = 'no pull requests found for branch';

export interface GhPullRequestServiceDeps {
  launcher: ProcessLauncher;
  git: Pick<GitService, 'hasAnyRemote'>;
  /** Merged over the launcher's environment. */
  env?: Record<string, string>;
}

interface GhResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Talks to GitHub through the gh CLI. Every method but numberFor throws a FactoryError naming the gh command when gh
 * cannot start, exits non-zero or prints something unexpected. find asks `gh pr view <branch>`; numberFor reads the
 * number from it and turns a failure into undefined.
 */
export class GhPullRequestService implements PullRequestService {
  constructor(private readonly deps: GhPullRequestServiceDeps) {}

  async close(input: { number: number; comment: string; cwd: string }): Promise<void> {
    await this.ghOrThrow(['pr', 'close', String(input.number)], ['--comment', input.comment], input.cwd);
  }

  /** Asks git about remotes only after a failure, because a missing or logged-out gh fails before it looks at them. */
  async find(input: { branch: string; cwd: string }): Promise<PullRequest | undefined> {
    try {
      return await this.view(input);
    } catch (error) {
      if (!this.deps.git.hasAnyRemote(input.cwd)) {
        return undefined;
      }
      throw error;
    }
  }

  async numberFor(input: { branch: string; cwd: string }): Promise<number | undefined> {
    try {
      return (await this.find(input))?.number;
    } catch {
      return undefined;
    }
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

  private async ghOrThrow(command: readonly string[], options: readonly string[], cwd: string): Promise<void> {
    const result = await this.run(command, options, cwd);

    if (result.exitCode !== 0) {
      throw ghFailure(command, result.stderr.trim() || `exit code ${result.exitCode}`);
    }
  }

  /** Runs `gh <command> <options>`. Throws only when gh cannot start. */
  private async run(command: readonly string[], options: readonly string[], cwd: string): Promise<GhResult> {
    try {
      return await this.gh([...command, ...options], cwd);
    } catch (error) {
      throw ghFailure(command, errorMessage(error));
    }
  }

  private async view(input: { branch: string; cwd: string }): Promise<PullRequest | undefined> {
    const command = ['pr', 'view', input.branch];
    const options = ['--json', 'number,state', '--jq', '"\\(.number) \\(.state)"'];
    const { exitCode, stdout, stderr } = await this.run(command, options, input.cwd);

    if (exitCode !== 0) {
      if (stderr.includes(NO_PULL_REQUEST)) {
        return undefined;
      }
      throw ghFailure(command, stderr.trim().replace(/\s+/g, ' ') || `exit code ${exitCode}`);
    }

    const pullRequest = parsePullRequest(stdout.trim());
    if (pullRequest === undefined) {
      throw ghFailure(command, `unexpected output ${JSON.stringify(stdout.trim())}`);
    }

    return pullRequest;
  }
}

function parsePullRequest(output: string): PullRequest | undefined {
  const [, number, state] = PR_NUMBER_AND_STATE.exec(output) ?? [];

  return number !== undefined && state !== undefined && isPullRequestState(state)
    ? { number: Number(number), state }
    : undefined;
}

/** Names the command and leaves out its options. */
function ghFailure(command: readonly string[], reason: string): FactoryError {
  return new FactoryError(`gh ${command.join(' ')} failed: ${reason}`);
}

async function readAll(stream: Readable): Promise<string> {
  let text = '';

  for await (const chunk of stream) {
    text += String(chunk);
  }

  return text;
}
