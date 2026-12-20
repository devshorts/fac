import type { FactoryAppApi, TaskView } from '../../../engine/engine-contracts.js';
import type { RunRecord, TaskState, TicketRef } from '../../../tasks/task-state.js';
import type { CliContext } from '../../cli-context.js';
import type { CommandSpec } from '../../command-spec.js';

import { FactoryError } from '../../../engine/errors.js';
import { dependencyLinks, type DependencyLinks } from '../../../queue/task-queue.js';
import { latestRuns } from '../../../tasks/latest-round.js';
import { runAgentLabel } from '../../../tasks/run-agent.js';
import { TaskStatusSchema } from '../../../tasks/task-state.js';
import { baseBranchFailureLabel } from '../../../views/base-branch-label.js';
import {
  awaitedIds,
  briefChatLabel,
  dependencyIdsLabel,
  gateLabel,
  noteText,
  roundSessionsLabel,
  scopesLabel,
  sizeDetailLabel,
  sizeLabel,
  statusLabel,
  waitReasonLabel,
  workingPersonas,
} from '../../../views/task-labels.js';
import { isTaskSortKey, TASK_SORT_KEYS, taskComparator, type TaskSortKey } from '../../../views/task-sort.js';
import { runWebSession } from '../../../web/web-session.js';
import { formatTable } from '../../output/text-table.js';
import { onboardCommand, startOnboardingFromCli } from '../setup/onboard-command.js';
import { newCommand } from './new-task-command.js';

export function everydayCommands(context: CliContext): CommandSpec[] {
  return [
    initCommand(context),
    onboardCommand(context),
    newCommand(context),
    statusCommand(context),
    webCommand(context),
  ];
}

function initCommand(context: CliContext): CommandSpec {
  return {
    name: 'init',
    description: 'Create .factory/ in this repo with the default workflow, personas and context folder',
    group: 'Everyday',
    options: [
      { flags: '--force', description: 'Overwrite files that already exist with the defaults' },
      { flags: '--onboard', description: 'Then start onboarding, as fac onboard does' },
    ],
    examples: [
      { run: 'fac init', explain: 'Set up .factory/ in the current repo; existing files are kept' },
      { run: 'fac init --force', explain: 'Reset every default file to the shipped version' },
      { run: 'fac init --onboard', explain: 'Set up .factory/, then have the onboarder tune it to this repo' },
    ],
    action: async invocation => {
      const outcome = context.initRepo(invocation.flag('force'));
      context.io.out(`Factory in ${outcome.repoRoot}/.factory`);

      outcome.created.forEach(file => {
        context.io.out(`  created  ${file}`);
      });

      outcome.skipped.forEach(file => {
        context.io.out(`  kept     ${file} (use --force to overwrite)`);
      });

      if (invocation.flag('onboard')) {
        await startOnboardingFromCli(context, { held: false });

        return;
      }

      context.io.out(
        'Next: run `fac onboard` to tune .factory/ to this repo, or commit .factory/ and run `fac new "<title>"`.'
      );
    },
  };
}

function statusCommand(context: CliContext): CommandSpec {
  return {
    name: 'status',
    description: 'Show tasks: id, size, stage, status, gate and title (one task in detail when an id is given)',
    group: 'Everyday',
    arguments: [{ syntax: '[id]', description: 'Task id, e.g. T-001; omit for all tasks' }],
    options: [
      { flags: '--json', description: 'Print TaskView JSON (always an array) for scripts and the skill' },
      {
        flags: '--sort <key>',
        description: `Order the list by id, status or title; default id. Status order: ${TaskStatusSchema.options.join(', ')}`,
      },
    ],
    examples: [
      { run: 'fac status', explain: 'Table of every task, and a warning when the base branch fails its checks' },
      { run: 'fac status T-001', explain: 'Details for one task' },
      { run: 'fac status --json', explain: 'Machine-readable list of all tasks' },
      { run: 'fac status --sort status', explain: 'Every task grouped by status, each group by id' },
    ],
    action: async invocation => {
      const sort = parseSortKey(invocation.optionText('sort'));
      const app = await context.openApp();
      const id = invocation.optionalText(0);
      const json = invocation.flag('json');
      context.io.out(renderStatus(app, { id, json, sort }));

      if (id === undefined && !json) {
        await printBaseBranchFailure(context, app);
      }
    },
  };
}

async function printBaseBranchFailure(context: CliContext, app: FactoryAppApi): Promise<void> {
  const failure = await app.baseBranchFailure();
  if (failure === undefined) {
    return;
  }

  const { lead, detail, runUrl } = baseBranchFailureLabel(failure);
  context.io.out(`\n${lead} ${detail}\n${runUrl}`);
}

/** The --sort value; undefined when the option is absent. */
function parseSortKey(raw: string | undefined): TaskSortKey | undefined {
  if (raw === undefined || isTaskSortKey(raw)) {
    return raw;
  }
  const keys = `${TASK_SORT_KEYS.slice(0, -1).join(', ')} or ${TASK_SORT_KEYS.at(-1) ?? ''}`;

  throw new FactoryError(`--sort must be ${keys}, not "${raw}"`);
}

function sortedTasks(app: FactoryAppApi, sort: TaskSortKey | undefined): TaskView[] {
  const views = app.listTasks();

  return sort === undefined ? views : views.toSorted(taskComparator(sort));
}

function renderStatus(
  app: FactoryAppApi,
  request: { id: string | undefined; json: boolean; sort: TaskSortKey | undefined }
): string {
  const { id, json, sort } = request;
  if (json) {
    return JSON.stringify(id === undefined ? sortedTasks(app, sort) : [app.getTask(id)], null, 2);
  }
  if (id === undefined) {
    return formatStatusTable(sortedTasks(app, sort));
  }
  const view = app.getTask(id);
  const tasks = app.listTasks().map(listed => listed.task);

  return formatTaskDetail(view, dependencyLinks(view.task, tasks));
}

export function formatStatusTable(views: readonly TaskView[]): string {
  if (views.length === 0) {
    return 'No tasks yet. Create one with `fac new <title>`.';
  }

  const hasScopes = views.some(view => view.task.scopes !== undefined);

  const rows = views.map(view => [
    view.task.id,
    sizeLabel(view),
    view.task.stage,
    statusCell(view),
    gateLabel(view),
    ...(hasScopes ? [scopesCell(view.task)] : []),
    view.task.title,
  ]);

  const scopesHeader = hasScopes ? ['SCOPES'] : [];

  return formatTable(['ID', 'SIZE', 'STAGE', 'STATUS', 'GATE', ...scopesHeader, 'TITLE'], rows);
}

const SCOPES_PER_CELL = 2;

/** The first scopes, then how many more there are, e.g. "a, a/b +3"; '-' without scopes. */
function scopesCell({ scopes = [] }: Pick<TaskState, 'scopes'>): string {
  const named = listOrDash(scopes.slice(0, SCOPES_PER_CELL));
  const rest = scopes.length - SCOPES_PER_CELL;

  return rest > 0 ? `${named} +${rest}` : named;
}

/** The status, with what a waiting task waits for, e.g. "awaiting_tasks (T-001)" or "failed (waits for a free slot)". */
function statusCell(view: TaskView): string {
  if (view.waitsForSlot) {
    return `${statusLabel(view)} (${waitReasonLabel(view)})`;
  }
  const ids = awaitedIds(view);

  return ids.length > 0 ? `${statusLabel(view)} (${ids.join(', ')})` : statusLabel(view);
}

function listOrDash(items: readonly string[]): string {
  return items.length === 0 ? '-' : items.join(', ');
}

/** "taste (<runId>)" of each of the latest runs, or "taste (salt, <runId>)" when there are several; ['-'] without runs. */
function lastRunLabels(runs: readonly RunRecord[]): string[] {
  const latest = latestRuns(runs);
  if (latest.length === 0) {
    return ['-'];
  }

  return latest.map(run => {
    const { stage, runId } = run;
    const agent = runAgentLabel(run);

    return latest.length === 1 || agent === undefined ? `${stage} (${runId})` : `${stage} (${agent}, ${runId})`;
  });
}

function ticketLabel(ticket: TicketRef | undefined): string {
  return ticket === undefined ? '-' : `${ticket.source} ${ticket.id} ${ticket.url}`;
}

function formatTaskDetail(view: TaskView, links: DependencyLinks): string {
  const { task } = view;
  const scopes = scopesLabel(task);

  const rows = [
    ['id', task.id],
    ['title', task.title],
    ['parent', task.parent ?? '-'],
    ['children', view.children.length === 0 ? '-' : view.children.join(', ')],
    ['stage', task.stage],
    ['size', sizeDetailLabel(view)],
    ['status', statusLabel(view)],
    ['gate', gateLabel(view)],
    ['waits for', dependencyIdsLabel(links.waitsFor, view.ended) || '-'],
    ['needed by', listOrDash(links.neededBy)],
    ['needs you', view.needsYou ? 'yes' : 'no'],
    ['driver', view.driverAlive ? 'running' : 'not running'],
    ['agents', listOrDash(workingPersonas(view))],
    ['branch', task.branch],
    ['worktree', task.worktree],
    ...(scopes === undefined ? [] : [['scopes', scopes]]),
    ['note', noteText(view) ?? '-'],
    ...lastRunLabels(task.runs).map(label => ['last run', label]),
    ['session', roundSessionsLabel(task) ?? '-'],
    ['brief', briefChatLabel(view.briefChat)],
    ['canvas', view.artifactUrl ?? '-'],
    ['ticket', ticketLabel(task.ticket)],
  ];

  return rows.map(([label, value]) => `${(label ?? '').padEnd(10)} ${value ?? ''}`).join('\n');
}

function webCommand(context: CliContext): CommandSpec {
  return {
    name: 'web',
    description: 'Serve a read-only live dashboard of every task on 127.0.0.1 and open it in the browser',
    group: 'Everyday',
    options: [
      { flags: '--port <n>', description: 'Port to listen on, 1 to 65535; default: any free port' },
      { flags: '--no-open', description: 'Print the URL without opening a browser' },
    ],
    examples: [
      { run: 'fac web', explain: 'Start the dashboard on a free port and open it' },
      { run: 'fac web --no-open', explain: 'Start the dashboard and print its URL only' },
      { run: 'fac web --port 7070', explain: 'Use a fixed port so a bookmark keeps working' },
    ],
    action: async invocation => {
      const port = parsePort(invocation.optionText('port'));
      const app = await context.openApp();

      await runWebSession({
        app,
        host: context.web,
        out: context.io.out,
        err: context.io.err,
        port,
        open: invocation.flag('open'),
      });
    },
  };
}

const PORT_PATTERN = /^\d+$/;
const MAX_PORT = 65535;

/** The --port value; 0 (OS-assigned) when the option is absent. */
export function parsePort(raw: string | undefined): number {
  if (raw === undefined) {
    return 0;
  }
  const port = PORT_PATTERN.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new FactoryError(`--port must be an integer from 1 to ${MAX_PORT}, not "${raw}"`);
  }

  return port;
}
