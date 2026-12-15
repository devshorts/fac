import type { Readable } from 'node:stream';

import { FactoryError } from '../engine/errors.js';
import type { ProcessLauncher } from '../process/process-launcher.js';
import type { PullRequestService } from './pull-request-service.js';

const PR_NUMBER = /^\d+$/;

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
 * Talks to GitHub through the gh CLI. numberFor asks `gh pr view <branch>`; a spawn error, a non-zero exit or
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

  async close(input: { number: number; comment: string; cwd: string }): Promise<void> {
    const args = ['pr', 'close', String(input.number), '--comment', input.comment];
    let result: GhResult;
    try {
      result = await this.gh(args, input.cwd);
    } catch (error) {
      throw new FactoryError(`gh pr close ${input.number} failed: ${error instanceof Error ? error.message : String(error)}`);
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
