import {
  type Gate,
  isApplyOnboardingStage,
  isCleanupStage,
  isCommandStage,
  isHookStage,
  isPersonaGroupStage,
  isTrialChecksStage,
  loopTarget,
  type Persona,
  type RunnerKind,
  type SkipUnless,
  type SkipWhen,
  type Stage,
  type TaskSize,
  TaskSizeSchema,
  type Workflow,
} from '../config/schema.js';
import { sizeSkipReason } from '../engine/workflow/stage-skip.js';
import { stageRuns } from '../tasks/latest-round.js';
import { type TaskState, type TaskStatus, TERMINAL_STATUSES } from '../tasks/task-state.js';

export interface GraphAgent {
  persona: string;
  runner: RunnerKind;
  /** null = runner default. */
  model: string | null;
}

/** One persona of a stage that runs several. */
export interface GraphPersona extends GraphAgent {
  /** null = every size the stage runs for. */
  sizes: TaskSize[] | null;
}

export type GraphRunner =
  | (GraphAgent & { kind: 'persona' })
  | { kind: 'apply-onboarding' }
  | { kind: 'cleanup' }
  | { kind: 'command' }
  | { kind: 'hook' }
  | { kind: 'personas'; personas: GraphPersona[] } // in run order
  | { kind: 'trial-checks' };

/** Present only when a task is overlaid. current wins over ran/skipped. */
export type OverlayState = 'current' | 'not-reached' | 'ran' | 'skipped';

export interface NodeOverlay {
  state: OverlayState;
  /** persona/command/cleanup runs of this stage; `setup` and `skipped` runs excluded. */
  runs: number;
}

export interface GraphNode {
  /** Stage name. */
  id: string;
  description: string;
  runner: GraphRunner;
  gate: Gate;
  /** null = every size. */
  sizes: TaskSize[] | null;
  skipUnless: SkipUnless | null;
  skipWhen: SkipWhen | null;
  overlay?: NodeOverlay;
}

export type GraphEdge =
  { kind: 'loop'; from: string; to: string; maxLoops: number } | { kind: 'next'; from: string; to: string };

export type LaneStageStatus = 'conditional' | 'runs' | 'skipped';

export interface LaneStage {
  stage: string;
  status: LaneStageStatus;
  skipReason?: string;
}

/** size null: the single path of an unsized workflow, or an unsized task. stages: every stage, workflow order. */
export interface GraphLane {
  size: TaskSize | null;
  stages: LaneStage[];
}

export interface WorkflowGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  lanes: GraphLane[];
  task?: { id: string; stage: string; status: TaskStatus };
}

export type GraphTask = Pick<TaskState, 'id' | 'runs' | 'size' | 'stage' | 'status'>;

export interface WorkflowGraphInput {
  workflow: Workflow;
  personas: ReadonlyMap<string, Persona>;
  /** Only this lane. */
  size?: TaskSize;
  /** Overlay; lanes = [lane for task.size?.value ?? null]. */
  task?: GraphTask;
}

function graphAgent(stageName: string, name: string, personas: ReadonlyMap<string, Persona>): GraphAgent {
  const persona = personas.get(name);
  if (persona === undefined) {
    throw new Error(`Stage "${stageName}" names persona "${name}", which is not loaded.`);
  }

  return { persona: persona.name, runner: persona.runner, model: persona.model ?? null };
}

function graphRunner(stage: Stage, personas: ReadonlyMap<string, Persona>): GraphRunner {
  if (isCleanupStage(stage)) {
    return { kind: 'cleanup' };
  }
  if (isApplyOnboardingStage(stage)) {
    return { kind: 'apply-onboarding' };
  }
  if (isTrialChecksStage(stage)) {
    return { kind: 'trial-checks' };
  }
  if (isCommandStage(stage)) {
    return { kind: 'command' };
  }
  if (isHookStage(stage)) {
    return { kind: 'hook' };
  }
  if (isPersonaGroupStage(stage)) {
    return {
      kind: 'personas',
      personas: stage.personas.map(entry => ({
        ...graphAgent(stage.name, entry.persona, personas),
        sizes: entry.sizes ?? null,
      })),
    };
  }

  return { kind: 'persona', ...graphAgent(stage.name, stage.persona, personas) };
}

function nodeOverlay(stage: Stage, task: GraphTask): NodeOverlay {
  const recorded = stageRuns(task.runs, stage.name);
  const runs = recorded.filter(run => run.kind !== 'skipped').length;
  if (stage.name === task.stage && !TERMINAL_STATUSES.has(task.status)) {
    return { state: 'current', runs };
  }
  if (recorded.at(-1)?.kind === 'skipped') {
    return { state: 'skipped', runs };
  }

  return { state: runs > 0 ? 'ran' : 'not-reached', runs };
}

function graphNode(stage: Stage, input: WorkflowGraphInput): GraphNode {
  const node: GraphNode = {
    id: stage.name,
    description: stage.description,
    runner: graphRunner(stage, input.personas),
    gate: stage.gate,
    sizes: stage.sizes ?? null,
    skipUnless: stage.skipUnless ?? null,
    skipWhen: stage.skipWhen ?? null,
  };

  return input.task === undefined ? node : { ...node, overlay: nodeOverlay(stage, input.task) };
}

function graphEdges(stages: readonly Stage[]): GraphEdge[] {
  const next = stages
    .slice(1)
    .map((stage, index): GraphEdge => ({ kind: 'next', from: stages[index]?.name ?? '', to: stage.name }));

  const loops = stages.flatMap((stage): GraphEdge[] => {
    const target = loopTarget(stage);

    return target === undefined
      ? []
      : [{ kind: 'loop', from: stage.name, to: target.onFail, maxLoops: target.maxLoops }];
  });

  return [...next, ...loops];
}

function laneStage(stage: Stage, size: TaskSize | null): LaneStage {
  const skipReason = sizeSkipReason(stage, size ?? undefined);
  if (skipReason !== undefined) {
    return { stage: stage.name, status: 'skipped', skipReason };
  }

  const unconditional = stage.skipUnless === undefined && stage.skipWhen === undefined;

  return { stage: stage.name, status: unconditional ? 'runs' : 'conditional' };
}

function selectLaneSizes(input: WorkflowGraphInput): (TaskSize | null)[] {
  if (input.task !== undefined) {
    return [input.task.size?.value ?? null];
  }
  if (input.size !== undefined) {
    return [input.size];
  }
  const sized = input.workflow.stages.some(stage => stage.sizes !== undefined);

  return sized ? [...TaskSizeSchema.options] : [null];
}

/**
 * Lanes: task -> its lane; else size -> [size]; else any stage has sizes -> small, medium, large; else [null].
 * Throws Error when a persona stage names a persona missing from `personas` (the loader rules this out).
 */
export function buildWorkflowGraph(input: WorkflowGraphInput): WorkflowGraph {
  const { stages } = input.workflow;

  const graph: WorkflowGraph = {
    nodes: stages.map(stage => graphNode(stage, input)),
    edges: graphEdges(stages),
    lanes: selectLaneSizes(input).map(size => ({ size, stages: stages.map(stage => laneStage(stage, size)) })),
  };

  const { task } = input;

  return task === undefined ? graph : { ...graph, task: { id: task.id, stage: task.stage, status: task.status } };
}

export type LoopEdge = Extract<GraphEdge, { kind: 'loop' }>;

export function loopEdges(edges: readonly GraphEdge[]): LoopEdge[] {
  return edges.filter((edge): edge is LoopEdge => edge.kind === 'loop');
}

/** The sizes of the graph's lanes; empty for the single path of an unsized workflow or task. */
export function laneSizes(graph: WorkflowGraph): TaskSize[] {
  return graph.lanes.flatMap(lane => (lane.size === null ? [] : [lane.size]));
}
