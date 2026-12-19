import type { CliContext } from '../../cli-context.js';
import type { CommandSpec } from '../../command-spec.js';

import { FactoryError } from '../../../engine/errors.js';
import { blockedLine } from '../../../engine/signals/blocked-report.js';
import { firstGitErrorLine } from '../../../git/git-failure.js';
import { GIT_NETWORK_ATTEMPTS, GIT_RETRY_WAIT_MS, runGitWithRetry } from '../../../git/git-network-retry.js';

const SUBCOMMANDS: ReadonlySet<string> = new Set(['commit', 'push']);

export function gitCommand(context: CliContext): CommandSpec {
  return {
    name: 'git',
    description: 'Run git commit or git push for a stage script, so that a failure stops the task for you to fix',
    group: 'Internal',
    arguments: [{ syntax: '<args...>', description: 'Arguments for git after --, starting with commit or push' }],
    examples: [
      {
        run: 'fac git -- push --set-upstream origin my-branch',
        explain: `Push; a network failure is tried ${GIT_NETWORK_ATTEMPTS} times, any other failure once`,
      },
      { run: 'fac git -- commit -m "Update the changelog"', explain: 'Commit; on failure print a BLOCKED: line' },
    ],
    action: async invocation => {
      await runGitForStage(context, invocation.textList(0));
    },
  };
}

async function runGitForStage(context: CliContext, args: readonly string[]): Promise<void> {
  const subcommand = args[0] ?? '';
  if (!SUBCOMMANDS.has(subcommand)) {
    throw new FactoryError(`fac git runs only commit and push, not "${subcommand}"`);
  }

  const result = await runGitWithRetry(args, {
    run: gitArgs => context.runGit(gitArgs),
    timers: context.timers,
    onRetry: attempt => {
      const progress = `attempt ${attempt} of ${GIT_NETWORK_ATTEMPTS}`;
      const wait = `${GIT_RETRY_WAIT_MS / 1000} s`;
      context.io.err(`git ${subcommand} failed on the network (${progress}); trying again in ${wait}`);
    },
  });

  if (result.exitCode !== 0) {
    context.io.err(blockedLine(`git ${subcommand} failed: ${firstGitErrorLine(result)}`));
    context.exit(result.exitCode);
  }
}
