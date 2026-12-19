import type { DecisionEntry } from '../../../tasks/decision-log.js';
import type { PerDecisionCell } from '../../../views/decision-text.js';
import type { CliContext } from '../../cli-context.js';
import type { CommandSpec } from '../../command-spec.js';

import { decisionCells } from '../../../views/decision-text.js';
import { formatTable } from '../../output/text-table.js';

const HEADERS: PerDecisionCell<string> = ['WHEN (UTC)', 'TASK', 'STAGE', 'ACTION', 'BY', 'DETAIL'];

export function decisionsCommand(context: CliContext): CommandSpec {
  return {
    name: 'decisions',
    description:
      'List what was decided for a task, oldest first, or for every task, newest first: answers, replies, approvals, ' +
      'splits, pauses, stops, cancels, resumes and tasks ended as done, with who sent each',
    group: 'Inspect',
    arguments: [{ syntax: '[id]', description: 'Task id, e.g. T-001; omit for every task' }],
    options: [{ flags: '--json', description: 'Print the decisions as JSON for scripts' }],
    examples: [
      { run: 'fac decisions', explain: "Every task's decisions, newest first" },
      { run: 'fac decisions T-001', explain: "One task's decisions, oldest first" },
      { run: 'fac decisions T-001 --json', explain: 'Machine-readable decisions' },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const id = invocation.optionalText(0);
      const entries = id === undefined ? app.allDecisions() : app.decisionLog(id);
      context.io.out(invocation.flag('json') ? JSON.stringify(entries, null, 2) : formatDecisions(entries));
    },
  };
}

function formatDecisions(entries: readonly DecisionEntry[]): string {
  if (entries.length === 0) {
    return 'No decisions yet.';
  }

  return formatTable(HEADERS, entries.map(decisionCells));
}
