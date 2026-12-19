import { personaForStage } from '../config/personas/stage-persona.js';
import {
  type Persona,
  personaEntries,
  personaOutputs,
  sizesOf,
  type Stage,
  type TaskSize,
  type Workflow,
} from '../config/schema.js';
import { TASK_BRIEF_FILE } from '../tasks/task-brief.js';
import { buildWorkflowGraph, type GraphNode, type GraphRunner } from './workflow-graph.js';

/** Files fac writes itself, before the first stage runs. */
export const FAC_WRITTEN_FILES: readonly string[] = [TASK_BRIEF_FILE];

/** The writer name fac appears under, beside the stage names. */
export const FAC_WRITER = 'fac';

export interface StageFiles {
  stage: string;
  runner: GraphRunner;
  /** What the stage's personas read (personaForStage), in entry then declaration order, deduped; [] without personas. */
  reads: string[];
  /** What the stage's personas write (personaOutputs), in entry order, deduped; [] without personas. */
  writes: string[];
}

export interface FileEntry {
  file: string;
  /** True only for FAC_WRITTEN_FILES; fac precedes every stage. */
  writtenByFac: boolean;
  /** Stage names, workflow order. */
  writtenBy: string[];
  /** Stage names, workflow order. */
  readBy: string[];
}

export type FileFinding =
  | { kind: 'loop-back'; file: string; reader: string; from: string }
  | { kind: 'read-before-write'; file: string; reader: string }
  | { kind: 'unread'; file: string; writers: string[] };

export type FileFindingKind = FileFinding['kind'];

export interface FileFlow {
  /** The --size lane; null = the whole workflow. */
  size: TaskSize | null;
  /** Workflow order; with a size, only the stages its lane runs or may run. */
  stages: StageFiles[];
  /** Order of first touch walking fac then the shown stages (reads, then writes); lists hold shown stages only. */
  files: FileEntry[];
  /** Always over the full workflow: per-reader findings by (reader index, file), then unread by (first writer index, file). */
  findings: FileFinding[];
}

export interface FileFlowInput {
  workflow: Workflow;
  personas: ReadonlyMap<string, Persona>;
  size?: TaskSize;
}

/** FAC_WRITER first when fac writes the file, then the writing stages in workflow order. */
export function writersOf(entry: FileEntry): string[] {
  return entry.writtenByFac ? [FAC_WRITER, ...entry.writtenBy] : entry.writtenBy;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

interface StageFilesInput {
  node: GraphNode;
  stage: Stage | undefined;
  personas: ReadonlyMap<string, Persona>;
  /** Leaves out the personas that do not run for this size; absent = every persona. */
  size?: TaskSize;
}

function stageFiles({ node, stage, personas, size }: StageFilesInput): StageFiles {
  const entries = stage === undefined ? [] : personaEntries(stage);
  const running = entries.filter(entry => size === undefined || sizesOf(entry).includes(size));
  const resolved = running.flatMap(entry => personaForStage(personas, entry) ?? []);

  return {
    stage: node.id,
    runner: node.runner,
    reads: unique(resolved.flatMap(persona => persona.reads)),
    writes: unique(resolved.flatMap(personaOutputs)),
  };
}

function isFacWritten(file: string): boolean {
  return FAC_WRITTEN_FILES.includes(file);
}

function compareKeys(a: readonly [number, string], b: readonly [number, string]): number {
  if (a[0] !== b[0]) {
    return a[0] - b[0];
  }

  if (a[1] === b[1]) {
    return 0;
  }

  return a[1] < b[1] ? -1 : 1;
}

function readerFinding(stages: readonly StageFiles[], readerIndex: number, file: string): FileFinding | undefined {
  if (isFacWritten(file)) {
    return undefined;
  }
  const reader = stages[readerIndex]?.stage ?? '';
  const writers = stages.flatMap((stage, index) => (stage.writes.includes(file) ? [index] : []));
  if (writers.length === 0) {
    return { kind: 'read-before-write', file, reader };
  }
  if (writers.some(index => index < readerIndex)) {
    return undefined;
  }
  const later = writers.find(index => index > readerIndex);

  return later === undefined ? undefined : { kind: 'loop-back', file, reader, from: stages[later]?.stage ?? '' };
}

/** Walks readers in workflow order and each reader's files sorted by name. */
function readerFindings(stages: readonly StageFiles[]): FileFinding[] {
  return stages.flatMap((stage, index) =>
    [...stage.reads].sort().flatMap(file => {
      const finding = readerFinding(stages, index, file);

      return finding === undefined ? [] : [finding];
    })
  );
}

function unreadFindings(stages: readonly StageFiles[]): FileFinding[] {
  const read = new Set(stages.flatMap(stage => stage.reads));

  const keyed = unique(stages.flatMap(stage => stage.writes))
    .filter(file => !read.has(file))
    .map(file => {
      const writers = stages.filter(stage => stage.writes.includes(file)).map(stage => stage.stage);
      const firstWriter = stages.findIndex(stage => stage.writes.includes(file));

      return { key: [firstWriter, file] as const, finding: { kind: 'unread', file, writers } satisfies FileFinding };
    });

  return keyed.sort((a, b) => compareKeys(a.key, b.key)).map(entry => entry.finding);
}

function fileEntries(stages: readonly StageFiles[]): FileEntry[] {
  const touched = unique([...FAC_WRITTEN_FILES, ...stages.flatMap(stage => [...stage.reads, ...stage.writes])]);

  return touched.map(file => ({
    file,
    writtenByFac: isFacWritten(file),
    writtenBy: stages.filter(stage => stage.writes.includes(file)).map(stage => stage.stage),
    readBy: stages.filter(stage => stage.reads.includes(file)).map(stage => stage.stage),
  }));
}

/**
 * Who reads and writes which task file. Findings cover the whole workflow; `size` filters only the stages
 * and files shown. Throws Error when a persona stage names a persona missing from `personas`.
 */
export function buildFileFlow(input: FileFlowInput): FileFlow {
  const { workflow, personas, size } = input;
  const graph = buildWorkflowGraph({ workflow, personas, size });
  const stagesByName = new Map(workflow.stages.map(stage => [stage.name, stage]));

  const filesFor = (laneSize?: TaskSize): StageFiles[] =>
    graph.nodes.map(node => stageFiles({ node, stage: stagesByName.get(node.id), personas, size: laneSize }));

  const all = filesFor();
  const lane = size === undefined ? [] : (graph.lanes[0]?.stages ?? []);
  const hidden = new Set(lane.filter(stage => stage.status === 'skipped').map(stage => stage.stage));
  const shown = filesFor(size).filter(stage => !hidden.has(stage.stage));

  return {
    size: size ?? null,
    stages: shown,
    files: fileEntries(shown),
    findings: [...readerFindings(all), ...unreadFindings(all)],
  };
}

/** The findings `--check` fails on: everything but loop-backs. */
export function blockingFindings(flow: FileFlow): FileFinding[] {
  return flow.findings.filter(finding => finding.kind !== 'loop-back');
}
