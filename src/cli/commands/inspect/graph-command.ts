import type { FactoryAppApi } from '../../../engine/engine-contracts.js';
import type { TaskState } from '../../../tasks/task-state.js';
import type { CliContext } from '../../cli-context.js';
import type { CommandSpec, Invocation } from '../../command-spec.js';

import { type TaskSize, TaskSizeSchema } from '../../../config/schema.js';
import { FactoryError } from '../../../engine/errors.js';
import { configForTask } from '../../../engine/workflow/task-workflow.js';
import { alsoWaitsForLabel, dependencyGraphRows } from '../../../graph/dependency-graph.js';
import { findingSummary } from '../../../graph/file-flow-labels.js';
import { renderFileFlowSvg } from '../../../graph/file-flow-svg.js';
import { formatFileFlowText } from '../../../graph/file-flow-text.js';
import { blockingFindings, buildFileFlow, type FileFlow } from '../../../graph/file-flow.js';
import { renderGraphSvg } from '../../../graph/graph-svg.js';
import { formatGraphText } from '../../../graph/graph-text.js';
import { taskNodeMark } from '../../../graph/task-node-mark.js';
import { buildWorkflowGraph, type WorkflowGraph } from '../../../graph/workflow-graph.js';
import { FactoryPaths } from '../../../paths/factory-paths.js';
import { dashboardRows, rowStatusLabel } from '../../../views/task-order.js';
import { formatColumns } from '../../output/text-table.js';

type Output = { kind: 'json' } | { kind: 'svg'; file: string | undefined } | { kind: 'text' };

/** Paths relative to the repo root, for messages; parseOutput runs before the app knows the root. */
const REPO_RELATIVE = new FactoryPaths('');
const WORKFLOW_SVG_LABEL = REPO_RELATIVE.workflowSvgFile;
const FILES_SVG_LABEL = REPO_RELATIVE.workflowFilesSvgFile;

function parseSize(text: string | undefined): TaskSize | undefined {
  if (text === undefined) {
    return undefined;
  }
  const parsed = TaskSizeSchema.safeParse(text);
  if (!parsed.success) {
    throw new FactoryError(`Unknown size "${text}". Valid sizes: ${TaskSizeSchema.options.join(', ')}.`);
  }

  return parsed.data;
}

function parseOutput(invocation: Invocation, defaultSvgLabel: string): Output {
  const svgFile = invocation.optionText('svg');
  const wantsSvg = invocation.isGiven('svg');
  const json = invocation.flag('json');
  if (wantsSvg && json) {
    throw new FactoryError('--svg and --json cannot be combined.');
  }
  if (svgFile?.trim() === '') {
    throw new FactoryError(`--svg needs a file name; omit it to write ${defaultSvgLabel}.`);
  }
  if (wantsSvg) {
    return { kind: 'svg', file: svgFile };
  }

  return json ? { kind: 'json' } : { kind: 'text' };
}

/** The task to overlay; a --size given alongside it must match the task's own size. */
function overlayTask(app: FactoryAppApi, taskId: string, size: TaskSize | undefined): TaskState {
  const { task } = app.getTask(taskId);
  if (size === undefined) {
    return task;
  }
  if (task.size === undefined) {
    throw new FactoryError(`${task.id} has no size; drop --size.`);
  }
  if (task.size.value !== size) {
    throw new FactoryError(`${task.id} is size ${task.size.value}; drop --size or pass --size ${task.size.value}.`);
  }

  return task;
}

function graphOf(app: FactoryAppApi, invocation: Invocation): WorkflowGraph {
  const size = parseSize(invocation.optionText('size'));
  const taskId = invocation.optionText('task');
  const task = taskId === undefined ? undefined : overlayTask(app, taskId, size);
  const config = task === undefined ? app.config : configForTask(app.config, task);

  return buildWorkflowGraph({ workflow: config.workflow, personas: config.personas, size, task });
}

function render(context: CliContext, app: FactoryAppApi, request: { graph: WorkflowGraph; output: Output }): string {
  const { graph, output } = request;
  if (output.kind === 'json') {
    return JSON.stringify(graph, null, 2);
  }
  if (output.kind === 'text') {
    return formatGraphText(graph);
  }

  return context.writeFile(output.file ?? app.paths.workflowSvgFile, renderGraphSvg(graph));
}

function renderFiles(context: CliContext, app: FactoryAppApi, request: { flow: FileFlow; output: Output }): string {
  const { flow, output } = request;
  if (output.kind === 'json') {
    return JSON.stringify(flow, null, 2);
  }
  if (output.kind === 'text') {
    return formatFileFlowText(flow);
  }

  return context.writeFile(output.file ?? app.paths.workflowFilesSvgFile, renderFileFlowSvg(flow));
}

const WORKFLOW_OPTIONS = ['size', 'task', 'files', 'check', 'svg', 'json'] as const;

function rejectDepsConflicts(invocation: Invocation): void {
  const given = WORKFLOW_OPTIONS.find(name => invocation.isGiven(name));
  if (given !== undefined) {
    throw new FactoryError(`--deps cannot be combined with --${given}.`);
  }
}

/** Every open task with the tasks that wait for it under it, in the dashboard's order. */
function formatDependencyGraph(app: FactoryAppApi): string {
  const tasks = dashboardRows(app.listTasks(), true);
  const rowOf = new Map(tasks.map(row => [row.view.task.id, row]));
  const rows = dependencyGraphRows(tasks.map(({ view }) => view.task));
  if (rows.length === 0) {
    return 'No open tasks.';
  }

  return formatColumns(
    rows.flatMap(({ taskId, prefix, alsoWaitsFor }) => {
      const row = rowOf.get(taskId);
      if (row === undefined) {
        return [];
      }
      const { view } = row;
      const title = `${view.task.title}${alsoWaitsForLabel(alsoWaitsFor)}`;

      return [[`${prefix}${taskNodeMark(view)}`, taskId, rowStatusLabel(row), title]];
    })
  );
}

function rejectFilesConflicts(invocation: Invocation, files: boolean): void {
  if (invocation.flag('check') && !files) {
    throw new FactoryError('--check needs --files.');
  }
  if (files && invocation.optionText('task') !== undefined) {
    throw new FactoryError('--task cannot be combined with --files.');
  }
}

/** Prints the file flow; with --check, one stderr line per blocking finding and exit 1 when there are any. */
function showFiles(context: CliContext, app: FactoryAppApi, request: { invocation: Invocation; output: Output }): void {
  const { invocation, output } = request;
  const size = parseSize(invocation.optionText('size'));
  const flow = buildFileFlow({ workflow: app.config.workflow, personas: app.config.personas, size });
  context.io.out(renderFiles(context, app, { flow, output }));
  if (!invocation.flag('check')) {
    return;
  }
  const blocking = blockingFindings(flow);
  if (blocking.length === 0) {
    return;
  }

  blocking.forEach(finding => {
    context.io.err(findingSummary(finding));
  });

  context.exit(1);
}

export function graphCommand(context: CliContext): CommandSpec {
  return {
    name: 'graph',
    description:
      'Draw the workflow as a text tree, one branch per task size, or write it as an SVG; with --files, show which stages read and write each task file; with --deps, show which open tasks wait for which',
    group: 'Inspect',
    options: [
      { flags: '--size <size>', description: "Show only this size's path: small, medium or large" },
      {
        flags: '--svg [file]',
        description: `Write an SVG diagram to file (default ${WORKFLOW_SVG_LABEL}, or ${FILES_SVG_LABEL} with --files) and print its path`,
      },
      { flags: '--task <id>', description: "Overlay one task's path: run counts, current stage, skipped stages" },
      {
        flags: '--json',
        description:
          'Print the graph model (nodes, edges, lanes) as JSON; with --files, the stages, files and findings',
      },
      { flags: '--files', description: 'Show which stages read and write each task file, by stage and by file' },
      {
        flags: '--check',
        description:
          'With --files, exit 1 when a stage reads a file nothing writes or a file is written but never read',
      },
      {
        flags: '--deps',
        description:
          'Draw the open tasks instead of the workflow, each above the tasks that wait for it; cannot be combined with other options',
      },
    ],
    examples: [
      { run: 'fac graph', explain: 'Compare the small, medium and large paths' },
      { run: 'fac graph --size small', explain: 'Only the stages a small task walks' },
      { run: 'fac graph --svg', explain: `Write ${WORKFLOW_SVG_LABEL}` },
      { run: 'fac graph --svg docs/workflow.svg', explain: 'Write the diagram to a file you choose' },
      { run: 'fac graph --task T-001', explain: 'See which stages T-001 ran and where it is now' },
      { run: "fac graph --json | jq '.lanes[].size'", explain: 'Read the graph from a script' },
      { run: 'fac graph --files', explain: 'See which stage reads and writes each task file' },
      {
        run: 'fac graph --files --check',
        explain: 'Fail when a file is read before any stage writes it, or written and never read',
      },
      { run: 'fac graph --files --svg', explain: `Write ${FILES_SVG_LABEL}` },
      { run: 'fac graph --deps', explain: 'See which open tasks wait for which' },
    ],
    action: async invocation => {
      if (invocation.flag('deps')) {
        rejectDepsConflicts(invocation);
        context.io.out(formatDependencyGraph(await context.openApp()));

        return;
      }
      const files = invocation.flag('files');
      rejectFilesConflicts(invocation, files);
      const output = parseOutput(invocation, files ? FILES_SVG_LABEL : WORKFLOW_SVG_LABEL);
      const app = await context.openApp();
      if (files) {
        showFiles(context, app, { invocation, output });

        return;
      }
      const graph = graphOf(app, invocation);
      context.io.out(render(context, app, { graph, output }));
    },
  };
}
