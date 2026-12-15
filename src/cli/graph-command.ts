import { TaskSizeSchema, type TaskSize } from '../config/schema.js';
import type { FactoryAppApi } from '../engine/engine-contracts.js';
import { FactoryError } from '../engine/errors.js';
import { configForTask } from '../engine/task-workflow.js';
import { renderGraphSvg } from '../graph/graph-svg.js';
import { formatGraphText } from '../graph/graph-text.js';
import { buildWorkflowGraph, type WorkflowGraph } from '../graph/workflow-graph.js';
import type { TaskState } from '../tasks/task-state.js';
import type { CliContext } from './cli-context.js';
import type { CommandSpec, Invocation } from './command-spec.js';

type Output = { kind: 'text' } | { kind: 'json' } | { kind: 'svg'; file: string | undefined };

function parseSize(text: string | undefined): TaskSize | undefined {
  if (text === undefined) return undefined;
  const parsed = TaskSizeSchema.safeParse(text);
  if (!parsed.success) {
    throw new FactoryError(`Unknown size "${text}". Valid sizes: ${TaskSizeSchema.options.join(', ')}.`);
  }
  return parsed.data;
}

/** Commander gives `--svg [file]` as true (no file) or a string, so both flag and optionText are read. */
function parseOutput(invocation: Invocation): Output {
  const svgFile = invocation.optionText('svg');
  const wantsSvg = invocation.flag('svg') || svgFile !== undefined;
  const json = invocation.flag('json');
  if (wantsSvg && json) throw new FactoryError('--svg and --json cannot be combined.');
  if (svgFile?.trim() === '') throw new FactoryError('--svg needs a file name; omit it to write .factory/workflow.svg.');
  if (wantsSvg) return { kind: 'svg', file: svgFile };
  return json ? { kind: 'json' } : { kind: 'text' };
}

/** The task to overlay; a --size given alongside it must match the task's own size. */
function overlayTask(app: FactoryAppApi, taskId: string, size: TaskSize | undefined): TaskState {
  const { task } = app.getTask(taskId);
  if (size === undefined) return task;
  if (task.size === undefined) throw new FactoryError(`${task.id} has no size; drop --size.`);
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
  if (output.kind === 'json') return JSON.stringify(graph, null, 2);
  if (output.kind === 'text') return formatGraphText(graph);
  return context.writeFile(output.file ?? app.paths.workflowSvgFile, renderGraphSvg(graph));
}

export function graphCommand(context: CliContext): CommandSpec {
  return {
    name: 'graph',
    description: 'Draw the workflow as a text tree, one branch per task size, or write it as an SVG',
    group: 'Inspect',
    options: [
      { flags: '--size <size>', description: "Show only this size's path: small, medium or large" },
      { flags: '--svg [file]', description: 'Write an SVG diagram to file (default .factory/workflow.svg) and print its path' },
      { flags: '--task <id>', description: "Overlay one task's path: run counts, current stage, skipped stages" },
      { flags: '--json', description: 'Print the graph model (nodes, edges, lanes) as JSON' },
    ],
    examples: [
      { run: 'fac graph', explain: 'Compare the small, medium and large paths' },
      { run: 'fac graph --size small', explain: 'Only the stages a small task walks' },
      { run: 'fac graph --svg', explain: 'Write .factory/workflow.svg' },
      { run: 'fac graph --svg docs/workflow.svg', explain: 'Write the diagram to a file you choose' },
      { run: 'fac graph --task T-001', explain: 'See which stages T-001 ran and where it is now' },
      { run: "fac graph --json | jq '.lanes[].size'", explain: 'Read the graph from a script' },
    ],
    action: async (invocation) => {
      const output = parseOutput(invocation);
      const app = await context.openApp();
      const graph = graphOf(app, invocation);
      context.io.out(render(context, app, { graph, output }));
    },
  };
}
