import type { SkipUnless, SkipWhen, TaskSize } from '../config/schema.js';

import { type GraphAgent, type GraphRunner, laneSizes, type LoopEdge, type WorkflowGraph } from './workflow-graph.js';

/** ` [medium, large]` after a persona that runs only for those sizes; empty when it runs for every size. */
export function entrySizesLabel(sizes: readonly TaskSize[] | null | undefined): string {
  return sizes === null || sizes === undefined ? '' : ` [${sizes.join(', ')}]`;
}

function agentLabel({ persona, runner, model }: GraphAgent): string {
  return `${persona} (${model === null ? runner : `${runner} ${model}`})`;
}

/**
 * `planner (claude)`, `synthesizer (claude opus)`, `command`, `cleanup`, `apply-onboarding` or `trial-checks`; one label
 * per persona, each with its sizes, for a stage with several.
 */
export function runnerLines(runner: GraphRunner): string[] {
  if (runner.kind === 'persona') {
    return [agentLabel(runner)];
  }
  if (runner.kind === 'personas') {
    return runner.personas.map(entry => `${agentLabel(entry)}${entrySizesLabel(entry.sizes)}`);
  }

  return [runner.kind];
}

/** The runnerLines on one line, joined with ` + `. */
export function runnerLabel(runner: GraphRunner): string {
  return runnerLines(runner).join(' + ');
}

/** `if plan-review FINDINGS`. */
export function conditionLabel(condition: SkipUnless): string {
  return `if ${condition.stage} ${condition.signal}`;
}

/** `unless sizeSet`. */
export function skipWhenLabel(condition: SkipWhen): string {
  return `unless ${condition}`;
}

/** `review <arrow> build (max 2)`. */
export function loopLabel(edge: LoopEdge, arrow: string): string {
  return `${edge.from} ${arrow} ${edge.to} (max ${edge.maxLoops})`;
}

/** `T-001 (large, review, running)`, or `T-001 (review, running)` for an unsized task. */
function taskHeading(task: NonNullable<WorkflowGraph['task']>, size: TaskSize | null): string {
  const parts = size === null ? [task.stage, task.status] : [size, task.stage, task.status];

  return `${task.id} (${parts.join(', ')})`;
}

/** The task heading, or `workflow: 9 stages, lanes small<sep>medium<sep>large` with no lanes part when unsized. */
export function graphHeading(graph: WorkflowGraph, laneSeparator: string): string {
  if (graph.task !== undefined) {
    return taskHeading(graph.task, graph.lanes[0]?.size ?? null);
  }
  const sizes = laneSizes(graph);
  const stages = `workflow: ${graph.nodes.length} stages`;

  return sizes.length === 0 ? stages : `${stages}, lanes ${sizes.join(laneSeparator)}`;
}
