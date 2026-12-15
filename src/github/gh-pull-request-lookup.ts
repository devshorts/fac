import type { Readable } from 'node:stream';

import type { ProcessLauncher } from '../process/process-launcher.js';
import type { PullRequestLookup } from './pull-request-lookup.js';

const PR_NUMBER = /^\d+$/;

export interface GhPullRequestLookupDeps {
  launcher: ProcessLauncher;
  /** Merged over process.env by the launcher. */
  env?: Record<string, string>;
}

/** Asks `gh pr view <branch>` for the PR number. A spawn error, a non-zero exit or unexpected output -> undefined. */
export class GhPullRequestLookup implements PullRequestLookup {
  constructor(private readonly deps: GhPullRequestLookupDeps) {}

  async numberFor(input: { branch: string; cwd: string }): Promise<number | undefined> {
    try {
      const output = await this.prView(input);
      return output !== undefined && PR_NUMBER.test(output) ? Number(output) : undefined;
    } catch {
      return undefined;
    }
  }

  private async prView(input: { branch: string; cwd: string }): Promise<string | undefined> {
    const args = ['pr', 'view', input.branch, '--json', 'number', '--jq', '.number'];
    const child = this.deps.launcher.spawn('gh', args, { cwd: input.cwd, env: this.deps.env ?? {} });
    child.stdin.end();
    child.stderr.resume();

    const [stdout, exitCode] = await Promise.all([readAll(child.stdout), child.exited]);
    return exitCode === 0 ? stdout.trim() : undefined;
  }
}

async function readAll(stream: Readable): Promise<string> {
  let text = '';
  for await (const chunk of stream) {
    text += String(chunk);
  }
  return text;
}
