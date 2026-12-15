import type { SkipUnless } from '../config/schema.js';
import type { GraphEdge, GraphRunner } from './workflow-graph.js';

type LoopEdge = Extract<GraphEdge, { kind: 'loop' }>;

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
