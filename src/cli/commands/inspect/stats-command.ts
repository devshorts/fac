import type { RunUsage, TaskState } from '../../../tasks/task-state.js';
import type { CliContext } from '../../cli-context.js';
import type { CommandSpec } from '../../command-spec.js';

import { formatDuration } from '../../../views/duration-label.js';
import {
  costLabel,
  factoryStats,
  type FactoryStats,
  type StageTotals,
  type StatsRow,
  statsRows,
  taskStats,
} from '../../../views/task-stats.js';
import { formatTable } from '../../output/text-table.js';
import { formatStatusTable } from '../tasks/everyday-commands.js';

const ABSENT = '-';
const USAGE_HEADERS = ['INPUT', 'OUTPUT', 'CACHE READ', 'CACHE WRITE', 'COST'] as const;
const TOTALS_HEADERS = ['WALL', ...USAGE_HEADERS, 'RUNS', 'LOOPS'] as const;

export function statsCommand(context: CliContext): CommandSpec {
  return {
    name: 'stats',
    description:
      'Show wall time, tokens, cost, runs, loops and models per stage of a task, and per agent where a stage ran several, or totals per task with a factory summary',
    group: 'Inspect',
    arguments: [{ syntax: '[id]', description: 'Task id, e.g. T-001; omit for every task and the factory summary' }],
    options: [{ flags: '--json', description: 'Print the stats as JSON (raw milliseconds and USD) for scripts' }],
    examples: [
      { run: 'fac stats', explain: "Every task plus median time to merge and each stage's share of wall time" },
      { run: 'fac stats T-001', explain: 'Totals per stage and agent of one task, with the models each ran on' },
      { run: 'fac stats --json | jq .summary', explain: 'Machine-readable factory summary' },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const id = invocation.optionalText(0);
      const json = invocation.flag('json');
      const stageOrder = app.config.workflow.stages.map(stage => stage.name);
      if (id !== undefined) {
        const { task } = app.getTask(id);
        context.io.out(json ? JSON.stringify(taskStats(task, stageOrder), null, 2) : formatTaskStats(task, stageOrder));

        return;
      }

      const stats = factoryStats(
        app.listTasks().map(view => view.task),
        stageOrder
      );

      context.io.out(json ? JSON.stringify(stats, null, 2) : formatFactoryStats(stats));
    },
  };
}

export function formatTaskStats(task: TaskState, stageOrder: readonly string[]): string {
  const heading = `${task.id}  ${task.title}  (${task.status})`;
  const stats = statsRows(task, stageOrder);
  if (stats.length === 0) {
    return `${heading}\n\nNo runs yet.`;
  }

  const rows = [
    ...stats.map(row => [rowLabel(row), ...totalsCells(row), row.models.join(', ') || ABSENT]),
    ['TOTAL', ...totalsCells(taskStats(task, stageOrder).total), ABSENT],
  ];

  return `${heading}\n\n${formatTable(['STAGE', ...TOTALS_HEADERS, 'MODELS'], rows)}`;
}

export function formatFactoryStats(stats: FactoryStats): string {
  if (stats.tasks.length === 0) {
    return formatStatusTable([]);
  }
  const { summary } = stats;

  const taskRows = stats.tasks.map(task => [
    task.taskId,
    task.status,
    ...totalsCells(task.total),
    optionalDuration(task.timeToMergeMs),
    task.title,
  ]);

  const shareRows = summary.stageShares.map(share => [
    share.stage,
    formatDuration(share.wallMs),
    formatShare(share.share),
  ]);

  return [
    formatTable(['ID', 'STATUS', ...TOTALS_HEADERS, 'TO MERGE', 'TITLE'], taskRows),
    '',
    `Tasks: ${summary.taskCount} (${summary.doneTaskCount} done, ${summary.cancelledTaskCount} cancelled, ${summary.mergedTaskCount} merged)`,
    `Median time to merge: ${optionalDuration(summary.medianTimeToMergeMs)}`,
    '',
    formatTable(['STAGE', 'WALL', 'SHARE'], shareRows),
  ].join('\n');
}

function rowLabel({ stage, persona }: StatsRow): string {
  return persona === undefined ? stage : `${stage} (${persona})`;
}

function totalsCells(totals: StageTotals): string[] {
  return [formatDuration(totals.wallMs), ...usageCells(totals.usage), String(totals.runs), String(totals.loops)];
}

function usageCells(usage: RunUsage): string[] {
  return [
    formatCount(usage.inputTokens),
    formatCount(usage.outputTokens),
    formatCount(usage.cacheReadTokens),
    formatCount(usage.cacheCreationTokens),
    costLabel(usage.costUsd),
  ];
}

function formatCount(count: number | undefined): string {
  return count === undefined ? ABSENT : count.toLocaleString('en-US');
}

function optionalDuration(ms: number | undefined): string {
  return ms === undefined ? ABSENT : formatDuration(ms);
}

function formatShare(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}
