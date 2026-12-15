import { conditionLabel, loopEdges, loopLabel, runnerLabel } from './graph-labels.js';
import type { GraphLane, GraphNode, LaneStage, WorkflowGraph } from './workflow-graph.js';

export type LineTone = 'normal' | 'dim' | 'highlight';

export interface GraphTextLine {
  text: string;
  tone: LineTone;
}

const COLUMN_GAP = '  ';
const BRANCH = '+-- ';
const LAST_BRANCH = '`-- ';
const RAIL = '|   ';
const BLANK = '    ';

/** A stage line before its columns are padded. */
interface StageRow {
  kind: 'stage';
  prefix: string;
  cells: [name: string, runner: string, gate: string, note: string];
  tone: LineTone;
}

interface PlainRow {
  kind: 'plain';
  text: string;
  tone: LineTone;
}

type Row = StageRow | PlainRow;

function plain(text: string): PlainRow {
  return { kind: 'plain', text, tone: 'normal' };
}

function header(graph: WorkflowGraph): string {
  const { task, lanes } = graph;
  if (task !== undefined) {
    const size = lanes[0]?.size;
    return `${task.id} (${[size, task.stage, task.status].filter((part) => part != null).join(', ')})`;
  }
  const sizes = lanes.flatMap((lane) => (lane.size === null ? [] : [lane.size]));
  const stages = `workflow: ${graph.nodes.length} stages`;
  return sizes.length === 0 ? stages : `${stages}, lanes ${sizes.join(' | ')}`;
}

function nameCell(node: GraphNode): string {
  const overlay = node.overlay;
  if (overlay === undefined) return node.id;
  const runs = overlay.runs > 0 ? ` x${overlay.runs}` : '';
  const current = overlay.state === 'current' ? ' <- current' : '';
  return `${node.id}${runs}${current}`;
}

function noteCell(node: GraphNode, laneStage: LaneStage): string {
  const notes: string[] = [];
  if (laneStage.skipReason !== undefined) notes.push(`skipped: ${laneStage.skipReason}`);
  else if (node.skipUnless !== null) notes.push(conditionLabel(node.skipUnless));
  if (node.overlay?.state === 'skipped' && laneStage.status !== 'skipped') notes.push('skipped');
  return notes.join(COLUMN_GAP);
}

function toneOf(node: GraphNode, laneStage: LaneStage): LineTone {
  if (node.overlay?.state === 'current') return 'highlight';
  return laneStage.status === 'skipped' || node.overlay?.state === 'skipped' ? 'dim' : 'normal';
}

function laneRows(graph: WorkflowGraph, lane: GraphLane, indent: string): Row[] {
  const loops = loopEdges(graph.edges);
  return lane.stages.flatMap((laneStage, index): Row[] => {
    const node = graph.nodes.find((candidate) => candidate.id === laneStage.stage);
    if (node === undefined) return [];
    const last = index === lane.stages.length - 1;
    const stage: StageRow = {
      kind: 'stage',
      prefix: `${indent}${last ? LAST_BRANCH : BRANCH}`,
      cells: [nameCell(node), runnerLabel(node.runner), `gate ${node.gate}`, noteCell(node, laneStage)],
      tone: toneOf(node, laneStage),
    };
    if (laneStage.status === 'skipped') return [stage];
    const childIndent = `${indent}${last ? BLANK : RAIL}${LAST_BRANCH}`;
    const loopRows = loops.filter((edge) => edge.from === node.id).map((edge) => plain(`${childIndent}${loopLabel(edge)}`));
    return [stage, ...loopRows];
  });
}

function graphRows(graph: WorkflowGraph): Row[] {
  const rows: Row[] = [plain(header(graph))];
  const branched = graph.lanes.some((lane) => lane.size !== null);
  graph.lanes.forEach((lane, index) => {
    if (!branched) {
      rows.push(...laneRows(graph, lane, ''));
      return;
    }
    const last = index === graph.lanes.length - 1;
    rows.push(plain(`${last ? LAST_BRANCH : BRANCH}${lane.size ?? ''}`), ...laneRows(graph, lane, last ? BLANK : RAIL));
  });
  return rows;
}

function columnWidths(rows: readonly Row[]): number[] {
  const stageRows = rows.filter((row): row is StageRow => row.kind === 'stage');
  return [0, 1, 2].map((column) => Math.max(0, ...stageRows.map((row) => row.cells[column]?.length ?? 0)));
}

function renderRow(row: Row, widths: readonly number[]): GraphTextLine {
  if (row.kind === 'plain') return { text: row.text, tone: row.tone };
  const padded = row.cells.map((cell, column) => cell.padEnd(widths[column] ?? 0));
  return { text: `${row.prefix}${padded.join(COLUMN_GAP)}`.trimEnd(), tone: row.tone };
}

/** The npm-ls style tree, one tone-tagged line each, so the CLI prints the text and the TUI colours it. */
export function graphTextLines(graph: WorkflowGraph): GraphTextLine[] {
  const rows = graphRows(graph);
  const widths = columnWidths(rows);
  return rows.map((row) => renderRow(row, widths));
}

export function formatGraphText(graph: WorkflowGraph): string {
  return graphTextLines(graph)
    .map((line) => line.text)
    .join('\n');
}
