import type { SkipUnless, TaskSize } from '../config/schema.js';

import { type GraphRunner, laneSizes, type LoopEdge, type WorkflowGraph } from './workflow-graph.js';

/** `planner (claude)`, `synthesizer (claude opus)`, `command`, `cleanup`, `apply-onboarding` or `trial-checks`. */
export function runnerLabel(runner: GraphRunner): string {
  if (runner.kind !== 'persona') {
    return runner.kind;
  }
  const engine = runner.model === null ? runner.runner : `${runner.runner} ${runner.model}`;

  return `${runner.persona} (${engine})`;
}

/** `if plan-review FINDINGS`. */
export function conditionLabel(condition: SkipUnless): string {
  return `if ${condition.stage} ${condition.signal}`;
}

/** `review --FAIL--> build (max 2)`. */
export function loopLabel(edge: LoopEdge): string {
  return `${edge.from} --FAIL--> ${edge.to} (max ${edge.maxLoops})`;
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
