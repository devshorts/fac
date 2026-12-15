import type { RunUsage } from '../tasks/task-state.js';
import { factoryStats, taskStats, type FactoryStats, type StageTotals, type TaskStats } from '../views/task-stats.js';
import type { CliContext } from './cli-context.js';
import type { CommandSpec } from './command-spec.js';
import { formatStatusTable } from './everyday-commands.js';
import { formatTable } from './text-table.js';

const ABSENT = '-';
const USAGE_HEADERS = ['INPUT', 'OUTPUT', 'CACHE READ', 'CACHE WRITE', 'COST'] as const;
const TOTALS_HEADERS = ['WALL', ...USAGE_HEADERS, 'RUNS', 'LOOPS'] as const;

export function statsCommand(context: CliContext): CommandSpec {
  return {
    name: 'stats',
    description: 'Show wall time, tokens, cost, runs and loops per stage for a task, or per task with a factory summary',
    group: 'Inspect',
    arguments: [{ syntax: '[id]', description: 'Task id, e.g. T-001; omit for every task and the factory summary' }],
    options: [{ flags: '--json', description: 'Print the stats as JSON (raw milliseconds and USD) for scripts' }],
    examples: [
      { run: 'fac stats', explain: "Every task plus median time to merge and each stage's share of wall time" },
      { run: 'fac stats T-001', explain: 'Per-stage totals for one task' },
      { run: 'fac stats --json | jq .summary', explain: 'Machine-readable factory summary' },
    ],
    action: async (invocation) => {
      const app = await context.openApp();
      const id = invocation.optionalText(0);
      const json = invocation.flag('json');
      const stageOrder = app.config.workflow.stages.map((stage) => stage.name);
      if (id !== undefined) {
        const stats = taskStats(app.getTask(id).task, stageOrder);
        context.io.out(json ? JSON.stringify(stats, null, 2) : formatTaskStats(stats));
        return;
      }
      const stats = factoryStats(app.listTasks().map((view) => view.task), stageOrder);
      context.io.out(json ? JSON.stringify(stats, null, 2) : formatFactoryStats(stats));
    },
  };
}

export function formatTaskStats(stats: TaskStats): string {
  const heading = `${stats.taskId}  ${stats.title}  (${stats.status})`;
  if (stats.stages.length === 0) {
    return `${heading}\n\nNo runs yet.`;
  }
  const rows = [...stats.stages.map((stage) => [stage.stage, ...totalsCells(stage)]), ['TOTAL', ...totalsCells(stats.total)]];
  return `${heading}\n\n${formatTable(['STAGE', ...TOTALS_HEADERS], rows)}`;
}

export function formatFactoryStats(stats: FactoryStats): string {
  if (stats.tasks.length === 0) {
    return formatStatusTable([]);
  }
  const { summary } = stats;
  const taskRows = stats.tasks.map((task) => [
    task.taskId,
    task.status,
    ...totalsCells(task.total),
    optionalDuration(task.timeToMergeMs),
    task.title,
  ]);
  const shareRows = summary.stageShares.map((share) => [share.stage, formatDuration(share.wallMs), formatShare(share.share)]);
  return [
    formatTable(['ID', 'STATUS', ...TOTALS_HEADERS, 'TO MERGE', 'TITLE'], taskRows),
    '',
    `Tasks: ${summary.taskCount} (${summary.mergedTaskCount} merged)`,
    `Median time to merge: ${optionalDuration(summary.medianTimeToMergeMs)}`,
    '',
    formatTable(['STAGE', 'WALL', 'SHARE'], shareRows),
  ].join('\n');
}

/**
 * Rounds to whole seconds first. Under a minute: "42s"; under an hour: "4m05s"; otherwise "1h05m" (seconds dropped,
 * not rounded into minutes).
 */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.round(Math.max(0, ms) / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalSeconds < 3600) {
    return `${totalMinutes}m${pad2(seconds)}s`;
  }
  return `${Math.floor(totalMinutes / 60)}h${pad2(totalMinutes % 60)}m`;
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
    usage.costUsd === undefined ? ABSENT : `$${usage.costUsd.toFixed(2)}`,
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

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}
