import type { SkipUnless, TaskSize } from '../config/schema.js';
import type { GraphEdge, GraphRunner, WorkflowGraph } from './workflow-graph.js';

export type LoopEdge = Extract<GraphEdge, { kind: 'loop' }>;

/** `planner (claude)`, `synthesizer (claude opus)`, `command` or `cleanup`. */
export function runnerLabel(runner: GraphRunner): string {
  if (runner.kind !== 'persona') return runner.kind;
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

export function loopEdges(edges: readonly GraphEdge[]): LoopEdge[] {
  return edges.filter((edge): edge is LoopEdge => edge.kind === 'loop');
}

/** `T-001 (large, review, running)`, or `T-001 (review, running)` for an unsized task. */
export function taskHeading(task: NonNullable<WorkflowGraph['task']>, size: TaskSize | null): string {
  const parts = size === null ? [task.stage, task.status] : [size, task.stage, task.status];
  return `${task.id} (${parts.join(', ')})`;
}

/** The sizes of the graph's lanes; empty for the single path of an unsized workflow or task. */
export function laneSizes(graph: WorkflowGraph): TaskSize[] {
  return graph.lanes.flatMap((lane) => (lane.size === null ? [] : [lane.size]));
}
