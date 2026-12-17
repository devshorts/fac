import { graphHeading, loopLabel, runnerLabel, runnerLines } from './graph-labels.js';
import { ARROW_DEFS, attrs, boxWidthFor, escapeXml, SVG_COLOR, textElement } from './svg-markup.js';
import {
  type GraphLane,
  type GraphNode,
  laneSizes,
  type LaneStage,
  type LoopEdge,
  loopEdges,
  type WorkflowGraph,
} from './workflow-graph.js';

/** Pixels. */
const LAYOUT = {
  margin: 20,
  labelWidth: 80,
  /** Of a box with one runner line. */
  boxHeight: 52,
  /** Between the runner lines of a box. */
  lineHeight: 16,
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
  boxHeight: number;
  left: number;
}

function boxWidth(graph: WorkflowGraph): number {
  return boxWidthFor(graph.nodes.flatMap(node => [node.id, ...runnerLines(node.runner)]));
}

/** Tall enough for the stage with the most runner lines, so every box of the graph lines up. */
function boxHeight(graph: WorkflowGraph): number {
  const mostLines = Math.max(1, ...graph.nodes.map(node => runnerLines(node.runner).length));

  return LAYOUT.boxHeight + (mostLines - 1) * LAYOUT.lineHeight;
}

function columnX(frame: Frame, stage: string): number {
  return frame.left + (frame.columns.get(stage) ?? 0) * (frame.boxWidth + LAYOUT.columnGap);
}

/** Loops whose source runs in the lane, shortest span first so shorter loops nest under longer ones. */
function placeLoops(frame: Frame, lane: GraphLane): PlacedLoop[] {
  const skipped = new Set(lane.stages.filter(stage => stage.status === 'skipped').map(stage => stage.stage));
  const span = (edge: LoopEdge) => (frame.columns.get(edge.from) ?? 0) - (frame.columns.get(edge.to) ?? 0);

  const loops = loopEdges(frame.graph.edges)
    .filter(edge => !skipped.has(edge.from))
    .sort((a, b) => span(a) - span(b));

  const intoTarget = (edge: LoopEdge) => loops.filter(other => other.to === edge.to);

  return loops.map((edge, index) => {
    const siblings = intoTarget(edge);
    const slot = siblings.indexOf(edge) - (siblings.length - 1) / 2;

    return { edge, height: LAYOUT.loopBase + index * LAYOUT.loopStep, targetShift: slot * LAYOUT.loopSpread };
  });
}

function headroom(loops: readonly PlacedLoop[]): number {
  const tallest = Math.max(0, ...loops.map(loop => loop.height));

  return tallest === 0 ? LAYOUT.emptyHeadroom : tallest + LAYOUT.loopLabelRoom;
}

function layoutRows(frame: Frame): RowLayout[] {
  let rowTop = LAYOUT.margin;

  return frame.graph.lanes.map(lane => {
    const loops = placeLoops(frame, lane);
    const boxTop = rowTop + headroom(loops);
    rowTop = boxTop + frame.boxHeight + LAYOUT.rowGap;

    return { lane, boxTop, loops };
  });
}

function gateMarker(node: GraphNode, right: number, top: number): string {
  if (node.gate === 'auto') {
    return '';
  }
  const cx = right - LAYOUT.gateRadius - 4;
  const cy = top + LAYOUT.gateRadius + 4;
  const circle = `<circle ${attrs({ cx, cy, r: LAYOUT.gateRadius, fill: SVG_COLOR.fill, stroke: SVG_COLOR.stroke })}/>`;

  const letter = textElement(
    'gate-letter',
    { x: cx, y: cy + 4, 'font-size': 12, 'text-anchor': 'middle' },
    node.gate === 'human' ? 'H' : '?'
  );

  return `<g class="gate gate-${node.gate}">${circle}${letter}</g>`;
}

interface StageBox {
  readonly node: GraphNode;
  readonly laneStage: LaneStage;
  readonly boxTop: number;
}

function stageGroup(frame: Frame, { node, laneStage, boxTop }: StageBox): string {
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
    height: frame.boxHeight,
    rx: 6,
    fill: SVG_COLOR.fill,
    stroke: SVG_COLOR.stroke,
    'stroke-width': current ? 3 : 1,
  })}/>`;

  const parts = [
    `<title>${escapeXml(`${node.id}: ${runnerLabel(node.runner)}, gate ${node.gate}`)}</title>`,
    box,
    textElement(
      'name',
      { x: center, y: boxTop + 22, 'font-size': 13, 'font-weight': 'bold', 'text-anchor': 'middle' },
      node.id
    ),
    ...runnerLines(node.runner).map((line, index) =>
      textElement(
        'runner',
        { x: center, y: boxTop + 40 + index * LAYOUT.lineHeight, 'font-size': 12, 'text-anchor': 'middle' },
        line
      )
    ),
    gateMarker(node, x + frame.boxWidth, boxTop),
    runs > 0
      ? textElement(
          'runs',
          { x: center, y: boxTop + frame.boxHeight + 16, 'font-size': 12, 'text-anchor': 'middle' },
          `x${runs}`
        )
      : '',
  ];

  const opacity = dimmed ? ` opacity="${DIMMED}"` : '';

  return `<g class="stage"${opacity}>${parts.join('')}</g>`;
}

function nextArrows(frame: Frame, row: RowLayout): string[] {
  const running = row.lane.stages.filter(stage => stage.status !== 'skipped').map(stage => stage.stage);
  const y = row.boxTop + frame.boxHeight / 2;

  return running.slice(1).map((to, index) => {
    const from = running[index] ?? to;
    const x1 = columnX(frame, from) + frame.boxWidth;
    const x2 = columnX(frame, to);

    return `<line ${attrs({ class: 'next', x1, y1: y, x2, y2: y, stroke: SVG_COLOR.stroke, 'marker-end': 'url(#arrow)' })}/>`;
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
    stroke: SVG_COLOR.stroke,
    'stroke-dasharray': '6 4',
    'marker-end': 'url(#arrow)',
  })}/>`;

  const label = textElement(
    'loop-label',
    { x: (fromX + toX) / 2, y: apex - 4, 'font-size': 12, 'text-anchor': 'middle' },
    `max ${loop.edge.maxLoops}`
  );

  return `${path}${label}`;
}

function laneGroup(frame: Frame, row: RowLayout): string {
  const { lane, boxTop } = row;

  const label =
    lane.size === null
      ? []
      : [
          textElement(
            'lane-label',
            { x: LAYOUT.margin, y: boxTop + frame.boxHeight / 2 + 5, 'font-size': 13, 'font-weight': 'bold' },
            lane.size
          ),
        ];

  const stages = lane.stages.flatMap(laneStage => {
    const node = frame.nodes.get(laneStage.stage);

    return node === undefined ? [] : [stageGroup(frame, { node, laneStage, boxTop })];
  });

  const body = [...label, ...stages, ...nextArrows(frame, row), ...row.loops.map(loop => loopPath(frame, row, loop))];

  return [
    `<g class="lane" ${attrs({ 'data-size': lane.size ?? 'any' })}>`,
    ...body.map(line => `  ${line}`),
    '</g>',
  ].join('\n');
}

function description(graph: WorkflowGraph): string {
  const loops = loopEdges(graph.edges).map(edge => loopLabel(edge, '--FAIL-->'));

  return loops.length === 0 ? 'No loop-backs.' : `Loop-backs: ${loops.join('; ')}.`;
}

function frameOf(graph: WorkflowGraph): Frame {
  return {
    graph,
    nodes: new Map(graph.nodes.map(node => [node.id, node])),
    columns: new Map(graph.nodes.map((node, index) => [node.id, index])),
    boxWidth: boxWidth(graph),
    boxHeight: boxHeight(graph),
    left: LAYOUT.margin + (laneSizes(graph).length === 0 ? 0 : LAYOUT.labelWidth),
  };
}

/** A standalone SVG document: one row per lane, one column per stage, loops arcing above each row. */
export function renderGraphSvg(graph: WorkflowGraph): string {
  const frame = frameOf(graph);
  const rows = layoutRows(frame);
  const columns = graph.nodes.length;
  const width = frame.left + columns * frame.boxWidth + (columns - 1) * LAYOUT.columnGap + LAYOUT.margin;
  const lastTop = rows.at(-1)?.boxTop ?? LAYOUT.margin;
  const height = lastTop + frame.boxHeight + LAYOUT.rowGap;

  const root = attrs({
    xmlns: 'http://www.w3.org/2000/svg',
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'font-family': 'sans-serif',
    fill: SVG_COLOR.text,
  });

  return [
    `<svg ${root}>`,
    `<title>${escapeXml(`fac ${graphHeading(graph, ', ')}`)}</title>`,
    `<desc>${escapeXml(description(graph))}</desc>`,
    ...ARROW_DEFS,
    `<rect ${attrs({ width: '100%', height: '100%', fill: SVG_COLOR.fill })}/>`,
    ...rows.map(row => laneGroup(frame, row)),
    '</svg>',
    '',
  ].join('\n');
}
