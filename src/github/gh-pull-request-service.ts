import type { Readable } from 'node:stream';

import { errorMessage, FactoryError } from '../engine/errors.js';
import type { ProcessLauncher } from '../process/process-launcher.js';
import type { PullRequest, PullRequestService, PullRequestState } from './pull-request-service.js';

const PR_NUMBER = /^\d+$/;
const PR_NUMBER_AND_STATE = /^(\d+) (OPEN|CLOSED|MERGED)$/;

export interface GhPullRequestServiceDeps {
  launcher: ProcessLauncher;
  /** Merged over process.env by the launcher. */
  env?: Record<string, string>;
}

interface GhResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Talks to GitHub through the gh CLI. numberFor and find ask `gh pr view <branch>`; a spawn error, a non-zero exit or
 * unexpected output -> undefined. close throws a FactoryError naming the gh command instead.
 */
export class GhPullRequestService implements PullRequestService {
  constructor(private readonly deps: GhPullRequestServiceDeps) {}

  async numberFor(input: { branch: string; cwd: string }): Promise<number | undefined> {
    try {
      const result = await this.gh(['pr', 'view', input.branch, '--json', 'number', '--jq', '.number'], input.cwd);
      const output = result.stdout.trim();
      return result.exitCode === 0 && PR_NUMBER.test(output) ? Number(output) : undefined;
    } catch {
      return undefined;
    }
  }

  async find(input: { branch: string; cwd: string }): Promise<PullRequest | undefined> {
    try {
      const args = ['pr', 'view', input.branch, '--json', 'number,state', '--jq', '"\\(.number) \\(.state)"'];
      const result = await this.gh(args, input.cwd);
      const match = result.exitCode === 0 ? PR_NUMBER_AND_STATE.exec(result.stdout.trim()) : null;
      return match === null ? undefined : { number: Number(match[1]), state: match[2] as PullRequestState };
    } catch {
      return undefined;
    }
  }

  async close(input: { number: number; comment: string; cwd: string }): Promise<void> {
    const args = ['pr', 'close', String(input.number), '--comment', input.comment];
    let result: GhResult;
    try {
      result = await this.gh(args, input.cwd);
    } catch (error) {
      throw new FactoryError(`gh pr close ${input.number} failed: ${errorMessage(error)}`);
    }
    if (result.exitCode !== 0) {
      const reason = result.stderr.trim() || `exit code ${result.exitCode}`;
      throw new FactoryError(`gh pr close ${input.number} failed: ${reason}`);
    }
  }

  private async gh(args: string[], cwd: string): Promise<GhResult> {
    const child = this.deps.launcher.spawn('gh', args, { cwd, env: this.deps.env ?? {} });
    child.stdin.end();

    const [stdout, stderr, exitCode] = await Promise.all([readAll(child.stdout), readAll(child.stderr), child.exited]);
    return { exitCode, stdout, stderr };
  }
}

async function readAll(stream: Readable): Promise<string> {
  let text = '';
  for await (const chunk of stream) {
    text += String(chunk);
  }
  return text;
}
