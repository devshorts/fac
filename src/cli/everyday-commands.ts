import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { RunRecord } from '../tasks/task-state.js';
import type { CliContext } from './cli-context.js';
import type { CommandSpec, Invocation } from './command-spec.js';

import { type TaskSize, TaskSizeSchema } from '../config/schema.js';
import { FactoryError } from '../engine/errors.js';
import { dependencyLinks, type DependencyLinks } from '../queue/task-queue.js';
import { latestRuns } from '../tasks/latest-round.js';
import { baseBranchFailureLabel } from '../views/base-branch-label.js';
import {
  awaitedIds,
  briefChatLabel,
  dependencyIdsLabel,
  gateLabel,
  noteText,
  roundSessionsLabel,
  sizeDetailLabel,
  sizeLabel,
  statusLabel,
  workingPersonas,
} from '../views/task-labels.js';
import { runWebSession } from '../web/web-session.js';
import { newTaskNextLine } from './new-task-next-line.js';
import { onboardCommand, startOnboardingFromCli } from './onboard-command.js';
import { formatTable } from './text-table.js';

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

function newCommand(context: CliContext): CommandSpec {
  return {
    name: 'new',
    description: 'Create a task (branch + worktree) and queue it; it starts when a slot is free',
    group: 'Everyday',
    arguments: [{ syntax: '<title...>', description: 'Task title; quotes are optional' }],
    options: [
      { flags: '--brief <text>', description: 'Longer description of the work, saved as brief.md' },
      { flags: '--brief-file <path>', description: 'Read the brief from a file instead' },
      {
        flags: '--size <size>',
        description: 'small, medium or large; decides which stages run and overrides the size intake picks',
      },
      { flags: '--after <id>', description: 'Start only after this task is done; repeat for more', repeatable: true },
      {
        flags: '--parent <id>',
        description: 'Record the task this one is a part of; it does not wait for that task',
      },
      { flags: '--hold', description: 'Same as --no-start' },
      { flags: '--no-start', description: 'Queue the task held; start it with fac queue release or fac resume' },
    ],
    examples: [
      {
        run: 'fac new Add dark mode toggle',
        explain: 'Create a task with only a title; it starts when a slot is free',
      },
      {
        run: 'fac new "Fix login timeout" --brief "Sessions expire after 5 min; should be 30"',
        explain: 'Give the intake persona more to work with',
      },
      { run: 'fac new Rework billing --brief-file notes/billing.md', explain: 'Use a written brief' },
      { run: 'fac new Fix typo in README --size small', explain: 'Skip planning and design for a tiny change' },
      { run: 'fac new Add export --after T-008 --after T-009', explain: 'Start only once T-008 and T-009 are done' },
      {
        run: 'fac new Add export API --parent T-008 --after T-009',
        explain: 'Create a part of T-008 that starts once T-009 is done',
      },
      { run: 'fac new Spike --hold', explain: 'Queue the task held until you release it' },
      { run: 'fac new Spike: search index --no-start', explain: 'Same as --hold' },
    ],
    action: async invocation => {
      const size = readSize(invocation);
      const app = await context.openApp();
      const held = invocation.flag('hold') || !invocation.flag('start');
      const parent = invocation.optionText('parent');

      const result = app.newTask({
        title: invocation.text(0),
        brief: readBrief(context, invocation),
        after: invocation.optionList('after'),
        size,
        ...(held ? { hold: { source: 'cli' as const } } : {}),
        ...(parent === undefined ? {} : { parent }),
      });

      const { task } = result;
      const sized = size === undefined ? '' : `, size ${size}`;
      context.io.out(`Created ${task.id} on ${task.branch} at stage ${task.stage}${sized}.`);
      context.io.out(newTaskNextLine(app, result));
    },
  };
}

function readSize(invocation: Invocation): TaskSize | undefined {
  const raw = invocation.optionText('size');
  if (raw === undefined) {
    return undefined;
  }
  const parsed = TaskSizeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new FactoryError(`--size must be small, medium or large, not "${raw}"`);
  }

  return parsed.data;
}

function readBrief(context: CliContext, invocation: Invocation): string {
  const text = invocation.optionText('brief');
  const file = invocation.optionText('briefFile');
  if (text !== undefined && file !== undefined) {
    throw new FactoryError('Use either --brief or --brief-file, not both.');
  }
  if (file !== undefined) {
    return context.readFile(file);
  }

  return text ?? '';
}

function statusCommand(context: CliContext): CommandSpec {
  return {
    name: 'status',
    description: 'Show tasks: id, size, stage, status, gate and title (one task in detail when an id is given)',
    group: 'Everyday',
    arguments: [{ syntax: '[id]', description: 'Task id, e.g. T-001; omit for all tasks' }],
    options: [{ flags: '--json', description: 'Print TaskView JSON (always an array) for scripts and the skill' }],
    examples: [
      { run: 'fac status', explain: 'Table of every task, and a warning when the base branch fails its checks' },
      { run: 'fac status T-001', explain: 'Details for one task' },
      { run: 'fac status --json', explain: 'Machine-readable list of all tasks' },
    ],
    action: async invocation => {
      const app = await context.openApp();
      const id = invocation.optionalText(0);
      const json = invocation.flag('json');
      context.io.out(renderStatus(app, { id, json }));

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

function renderStatus(app: FactoryAppApi, request: { id: string | undefined; json: boolean }): string {
  const { id, json } = request;
  if (json) {
    return JSON.stringify(id === undefined ? app.listTasks() : [app.getTask(id)], null, 2);
  }
  if (id === undefined) {
    return formatStatusTable(app.listTasks());
  }
  const view = app.getTask(id);
  const tasks = app.listTasks().map(listed => listed.task);

  return formatTaskDetail(view, dependencyLinks(view.task, tasks));
}

export function formatStatusTable(views: readonly TaskView[]): string {
  if (views.length === 0) {
    return 'No tasks yet. Create one with `fac new <title>`.';
  }

  const rows = views.map(view => [
    view.task.id,
    sizeLabel(view),
    view.task.stage,
    statusCell(view),
    gateLabel(view),
    view.task.title,
  ]);

  return formatTable(['ID', 'SIZE', 'STAGE', 'STATUS', 'GATE', 'TITLE'], rows);
}

/** The status, with the tasks that a waiting task waits for, e.g. "awaiting_tasks (T-001)". */
function statusCell(view: TaskView): string {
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

  return latest.map(({ stage, persona, runId }) =>
    latest.length === 1 || persona === undefined ? `${stage} (${runId})` : `${stage} (${persona}, ${runId})`
  );
}

function formatTaskDetail(view: TaskView, links: DependencyLinks): string {
  const { task } = view;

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
    ['note', noteText(view) ?? '-'],
    ...lastRunLabels(task.runs).map(label => ['last run', label]),
    ['session', roundSessionsLabel(task) ?? '-'],
    ['brief', briefChatLabel(view.briefChat)],
    ['canvas', view.artifactUrl ?? '-'],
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
