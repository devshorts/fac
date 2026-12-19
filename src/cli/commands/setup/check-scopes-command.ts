import type { ScopeCheckPlan } from '../../../engine/engine-contracts.js';
import type { CliContext } from '../../cli-context.js';
import type { CommandSpec } from '../../command-spec.js';

import { onOneLine } from '../../../config/parsing/one-line.js';

export function checkScopesCommand(context: CliContext): CommandSpec {
  return {
    name: 'check-scopes',
    description: 'Run the checks of every scope a task touches (the builder and the merge stage run this)',
    group: 'Internal',
    arguments: [{ syntax: '<id>', description: 'Task id, e.g. T-001' }],
    examples: [
      {
        run: 'fac check-scopes T-001',
        explain: 'Run the checks in this checkout; prints nothing when no touched scope has checks',
      },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const plan = await app.scopeChecks(invocation.text(0), context.cwd);

      plan.skipped.forEach(({ folder, file, reason }) => {
        context.io.err(`scope ${folder}: skipped, invalid ${file}: ${onOneLine(reason)}`);
      });

      const failures = await runChecks(context, plan);

      failures.forEach(failure => {
        context.io.err(failure);
      });

      if (failures.length > 0) {
        context.exit(1);
      }
    },
  };
}

/** Runs every check, also after one failed; a line per failure. */
async function runChecks(context: CliContext, { checks, checkout, env }: ScopeCheckPlan): Promise<string[]> {
  const failures: string[] = [];

  for (const { scope, command } of checks) {
    const label = onOneLine(command);
    context.io.out(`scope ${scope}: ${label}`);
    const exitCode = await context.runShell(command, { cwd: checkout, env });
    if (exitCode !== 0) {
      failures.push(`scope ${scope}: check failed (exit ${exitCode}): ${label}`);
    }
  }

  return failures;
}
