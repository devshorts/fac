import { laneSizes, loopEdges, loopLabel, runnerLabel, taskHeading, type LoopEdge } from './graph-labels.js';
import type { GraphLane, GraphNode, LaneStage, WorkflowGraph } from './workflow-graph.js';

/** Neutral greys on white so the diagram reads in light-mode viewers; meaning never rides on colour. */
const COLOR = { stroke: '#333333', text: '#222222', fill: '#ffffff' } as const;

/** Pixels. */
const LAYOUT = {
  margin: 20,
  labelWidth: 80,
  boxHeight: 52,
  minBoxWidth: 120,
  /** Rough advance of one character, used to size boxes to the longest label. */
  charWidth: 7,
  boxPadding: 16,
  columnGap: 36,
  /** Space between rows; also holds the run-count label under each box. */
  rowGap: 28,
  loopBase: 22,
  loopStep: 20,
  /** Room above the tallest loop for its `max N` label. */
  loopLabelRoom: 18,
  emptyHeadroom: 8,
  gateRadius: 9,
  loopSpread: 10,
} as const;

const DIMMED = 0.35;

interface PlacedLoop {
  edge: LoopEdge;
  /** Pixels above the box tops. */
  height: number;
  /** Horizontal shift of the end point at the target box, so loops into one stage do not overlap. */
  targetShift: number;
}

interface RowLayout {
  lane: GraphLane;
  boxTop: number;
  loops: PlacedLoop[];
}

interface Frame {
  graph: WorkflowGraph;
  nodes: ReadonlyMap<string, GraphNode>;
  columns: ReadonlyMap<string, number>;
  boxWidth: number;
  left: number;
}

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' }[char] ?? ''};`);
}

function attrs(values: Record<string, string | number>): string {
  return Object.entries(values)
    .map(([name, value]) => `${name}="${escapeXml(String(value))}"`)
    .join(' ');
}

function textElement(className: string, at: Record<string, string | number>, content: string): string {
  return `<text ${attrs({ class: className, ...at })}>${escapeXml(content)}</text>`;
}

function boxWidth(graph: WorkflowGraph): number {
  const longest = Math.max(...graph.nodes.flatMap((node) => [node.id.length, runnerLabel(node.runner).length]));
  return Math.max(LAYOUT.minBoxWidth, longest * LAYOUT.charWidth + LAYOUT.boxPadding);
}

function columnX(frame: Frame, stage: string): number {
  return frame.left + (frame.columns.get(stage) ?? 0) * (frame.boxWidth + LAYOUT.columnGap);
}

/** Loops whose source runs in the lane, shortest span first so shorter loops nest under longer ones. */
function placeLoops(frame: Frame, lane: GraphLane): PlacedLoop[] {
  const skipped = new Set(lane.stages.filter((stage) => stage.status === 'skipped').map((stage) => stage.stage));
  const span = (edge: LoopEdge) => (frame.columns.get(edge.from) ?? 0) - (frame.columns.get(edge.to) ?? 0);
  const loops = loopEdges(frame.graph.edges)
    .filter((edge) => !skipped.has(edge.from))
    .sort((a, b) => span(a) - span(b));
  const intoTarget = (edge: LoopEdge) => loops.filter((other) => other.to === edge.to);
  return loops.map((edge, index) => {
    const siblings = intoTarget(edge);
    const slot = siblings.indexOf(edge) - (siblings.length - 1) / 2;
    return { edge, height: LAYOUT.loopBase + index * LAYOUT.loopStep, targetShift: slot * LAYOUT.loopSpread };
  });
}

function headroom(loops: readonly PlacedLoop[]): number {
  const tallest = Math.max(0, ...loops.map((loop) => loop.height));
  return tallest === 0 ? LAYOUT.emptyHeadroom : tallest + LAYOUT.loopLabelRoom;
}

function layoutRows(frame: Frame): RowLayout[] {
  let rowTop = LAYOUT.margin;
  return frame.graph.lanes.map((lane) => {
    const loops = placeLoops(frame, lane);
    const boxTop = rowTop + headroom(loops);
    rowTop = boxTop + LAYOUT.boxHeight + LAYOUT.rowGap;
    return { lane, boxTop, loops };
  });
}

function gateMarker(node: GraphNode, right: number, top: number): string {
  if (node.gate === 'auto') return '';
  const cx = right - LAYOUT.gateRadius - 4;
  const cy = top + LAYOUT.gateRadius + 4;
  const circle = `<circle ${attrs({ cx, cy, r: LAYOUT.gateRadius, fill: COLOR.fill, stroke: COLOR.stroke })}/>`;
  const letter = textElement('gate-letter', { x: cx, y: cy + 4, 'font-size': 12, 'text-anchor': 'middle' }, node.gate === 'human' ? 'H' : '?');
  return `<g class="gate gate-${node.gate}">${circle}${letter}</g>`;
}

function stageGroup(frame: Frame, node: GraphNode, laneStage: LaneStage, boxTop: number): string {
  const x = columnX(frame, node.id);
  const center = x + frame.boxWidth / 2;
  const dimmed = laneStage.status === 'skipped' || node.overlay?.state === 'skipped';
  const current = node.overlay?.state === 'current';
  const runs = node.overlay?.runs ?? 0;
  const box = `<rect ${attrs({
    class: 'box',
    x,
    y: boxTop,
    width: frame.boxWidth,
    height: LAYOUT.boxHeight,
    rx: 6,
    fill: COLOR.fill,
    stroke: COLOR.stroke,
    'stroke-width': current ? 3 : 1,
  })}/>`;
  const parts = [
    `<title>${escapeXml(`${node.id}: ${runnerLabel(node.runner)}, gate ${node.gate}`)}</title>`,
    box,
    textElement('name', { x: center, y: boxTop + 22, 'font-size': 13, 'font-weight': 'bold', 'text-anchor': 'middle' }, node.id),
    textElement('runner', { x: center, y: boxTop + 40, 'font-size': 12, 'text-anchor': 'middle' }, runnerLabel(node.runner)),
    gateMarker(node, x + frame.boxWidth, boxTop),
    runs > 0 ? textElement('runs', { x: center, y: boxTop + LAYOUT.boxHeight + 16, 'font-size': 12, 'text-anchor': 'middle' }, `x${runs}`) : '',
  ];
  const opacity = dimmed ? ` opacity="${DIMMED}"` : '';
  return `<g class="stage"${opacity}>${parts.join('')}</g>`;
}

function nextArrows(frame: Frame, row: RowLayout): string[] {
  const running = row.lane.stages.filter((stage) => stage.status !== 'skipped').map((stage) => stage.stage);
  const y = row.boxTop + LAYOUT.boxHeight / 2;
  return running.slice(1).map((to, index) => {
    const from = running[index] ?? to;
    const x1 = columnX(frame, from) + frame.boxWidth;
    const x2 = columnX(frame, to);
    return `<line ${attrs({ class: 'next', x1, y1: y, x2, y2: y, stroke: COLOR.stroke, 'marker-end': 'url(#arrow)' })}/>`;
  });
}

function loopPath(frame: Frame, row: RowLayout, loop: PlacedLoop): string {
  const fromX = columnX(frame, loop.edge.from) + frame.boxWidth / 2;
  const toX = columnX(frame, loop.edge.to) + frame.boxWidth / 2 + loop.targetShift;
  const top = row.boxTop;
  const apex = top - loop.height;
  const d = `M ${fromX} ${top} L ${fromX} ${apex} L ${toX} ${apex} L ${toX} ${top}`;
  const path = `<path ${attrs({
    class: 'loop',
    d,
    fill: 'none',
    stroke: COLOR.stroke,
    'stroke-dasharray': '6 4',
    'marker-end': 'url(#arrow)',
  })}/>`;
  const label = textElement('loop-label', { x: (fromX + toX) / 2, y: apex - 4, 'font-size': 12, 'text-anchor': 'middle' }, `max ${loop.edge.maxLoops}`);
  return `${path}${label}`;
}

function laneGroup(frame: Frame, row: RowLayout): string {
  const { lane, boxTop } = row;
  const label =
    lane.size === null
      ? []
      : [textElement('lane-label', { x: LAYOUT.margin, y: boxTop + LAYOUT.boxHeight / 2 + 5, 'font-size': 13, 'font-weight': 'bold' }, lane.size)];
  const stages = lane.stages.flatMap((laneStage) => {
    const node = frame.nodes.get(laneStage.stage);
    return node === undefined ? [] : [stageGroup(frame, node, laneStage, boxTop)];
  });
  const body = [...label, ...stages, ...nextArrows(frame, row), ...row.loops.map((loop) => loopPath(frame, row, loop))];
  return [`<g class="lane" ${attrs({ 'data-size': lane.size ?? 'any' })}>`, ...body.map((line) => `  ${line}`), '</g>'].join('\n');
}

function title(graph: WorkflowGraph): string {
  if (graph.task !== undefined) return `fac workflow: ${taskHeading(graph.task, graph.lanes[0]?.size ?? null)}`;
  const sizes = laneSizes(graph);
  const stages = `fac workflow: ${graph.nodes.length} stages`;
  return sizes.length === 0 ? stages : `${stages}, lanes ${sizes.join(', ')}`;
}

function description(graph: WorkflowGraph): string {
  const loops = loopEdges(graph.edges).map(loopLabel);
  return loops.length === 0 ? 'No loop-backs.' : `Loop-backs: ${loops.join('; ')}.`;
}

function frameOf(graph: WorkflowGraph): Frame {
  return {
    graph,
    nodes: new Map(graph.nodes.map((node) => [node.id, node])),
    columns: new Map(graph.nodes.map((node, index) => [node.id, index])),
    boxWidth: boxWidth(graph),
    left: LAYOUT.margin + (laneSizes(graph).length === 0 ? 0 : LAYOUT.labelWidth),
  };
}

const ARROW_DEFS = [
  '<defs>',
  `  <marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">`,
  `    <path d="M 0 0 L 10 5 L 0 10 z" fill="${COLOR.stroke}"/>`,
  '  </marker>',
  '</defs>',
];

/** A standalone SVG document: one row per lane, one column per stage, loops arcing above each row. */
export function renderGraphSvg(graph: WorkflowGraph): string {
  const frame = frameOf(graph);
  const rows = layoutRows(frame);
  const columns = graph.nodes.length;
  const width = frame.left + columns * frame.boxWidth + (columns - 1) * LAYOUT.columnGap + LAYOUT.margin;
  const lastTop = rows.at(-1)?.boxTop ?? LAYOUT.margin;
  const height = lastTop + LAYOUT.boxHeight + LAYOUT.rowGap;
  const root = attrs({
    xmlns: 'http://www.w3.org/2000/svg',
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'font-family': 'sans-serif',
    fill: COLOR.text,
  });
  return [
    `<svg ${root}>`,
    `<title>${escapeXml(title(graph))}</title>`,
    `<desc>${escapeXml(description(graph))}</desc>`,
    ...ARROW_DEFS,
    `<rect ${attrs({ width: '100%', height: '100%', fill: COLOR.fill })}/>`,
    ...rows.map((row) => laneGroup(frame, row)),
    '</svg>',
    '',
  ].join('\n');
}
