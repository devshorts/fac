import { findingSummary } from './file-flow-labels.js';
import type { FileFlow } from './file-flow.js';
import { runnerLabel } from './graph-labels.js';
import { ARROW_DEFS, attrs, escapeXml, SVG_COLOR, textElement } from './svg-markup.js';

/** Pixels. */
const LAYOUT = {
  margin: 20,
  boxHeight: 44,
  rowGap: 12,
  minBoxWidth: 120,
  /** Rough advance of one character, used to size boxes to the longest label. */
  charWidth: 7,
  boxPadding: 16,
  /** Space between the stage and file columns, where the arrows run. */
  columnGap: 260,
  /** Vertical offset of write (above) and read (below) arrow ends from a box's middle, so the two never overlap. */
  arrowOffset: 6,
} as const;

const FAC_WRITER = 'fac';

interface Box {
  id: string;
  lines: string[];
  top: number;
}

interface Frame {
  writers: Box[];
  files: Box[];
  stageWidth: number;
  fileWidth: number;
  fileLeft: number;
}

function widthFor(boxes: readonly Box[]): number {
  const longest = Math.max(0, ...boxes.flatMap((box) => box.lines.map((line) => line.length)));
  return Math.max(LAYOUT.minBoxWidth, longest * LAYOUT.charWidth + LAYOUT.boxPadding);
}

function stacked(entries: readonly { id: string; lines: string[] }[]): Box[] {
  return entries.map((entry, index) => ({ ...entry, top: LAYOUT.margin + index * (LAYOUT.boxHeight + LAYOUT.rowGap) }));
}

function frameOf(flow: FileFlow): Frame {
  const fac = flow.files.some((entry) => entry.writtenByFac) ? [{ id: FAC_WRITER, lines: [FAC_WRITER, 'at task creation'] }] : [];
  const writers = stacked([...fac, ...flow.stages.map((stage) => ({ id: stage.stage, lines: [stage.stage, runnerLabel(stage.runner)] }))]);
  const files = stacked(flow.files.map((entry) => ({ id: entry.file, lines: [entry.file] })));
  const stageWidth = widthFor(writers);
  return { writers, files, stageWidth, fileWidth: widthFor(files), fileLeft: LAYOUT.margin + stageWidth + LAYOUT.columnGap };
}

function boxGroup(className: 'stage' | 'file', box: Box, at: { x: number; width: number }): string {
  const rect = `<rect ${attrs({ class: 'box', x: at.x, y: box.top, width: at.width, height: LAYOUT.boxHeight, rx: 6, fill: SVG_COLOR.fill, stroke: SVG_COLOR.stroke })}/>`;
  const center = at.x + at.width / 2;
  const [name = '', detail] = box.lines;
  const texts = [
    textElement('name', { x: center, y: box.top + (detail === undefined ? 27 : 19), 'font-size': 13, 'font-weight': 'bold', 'text-anchor': 'middle' }, name),
    detail === undefined ? '' : textElement('runner', { x: center, y: box.top + 35, 'font-size': 12, 'text-anchor': 'middle' }, detail),
  ];
  return `<g class="${className}">${rect}${texts.join('')}</g>`;
}

function middle(box: Box): number {
  return box.top + LAYOUT.boxHeight / 2;
}

function writeArrow(frame: Frame, writer: Box, file: Box): string {
  const x1 = LAYOUT.margin + frame.stageWidth;
  const y1 = middle(writer) - LAYOUT.arrowOffset;
  const y2 = middle(file) - LAYOUT.arrowOffset;
  return `<line ${attrs({ class: 'write', x1, y1, x2: frame.fileLeft, y2, stroke: SVG_COLOR.stroke, 'marker-end': 'url(#arrow)' })}/>`;
}

function readArrow(frame: Frame, file: Box, reader: { box: Box; loopBack: boolean }): string {
  const fromX = frame.fileLeft;
  const toX = LAYOUT.margin + frame.stageWidth;
  const fromY = middle(file) + LAYOUT.arrowOffset;
  const toY = middle(reader.box) + LAYOUT.arrowOffset;
  const bend = (fromX + toX) / 2;
  return `<path ${attrs({
    class: reader.loopBack ? 'read loop-back' : 'read',
    d: `M ${fromX} ${fromY} C ${bend} ${fromY} ${bend} ${toY} ${toX} ${toY}`,
    fill: 'none',
    stroke: SVG_COLOR.stroke,
    'stroke-dasharray': reader.loopBack ? '2 3' : '6 4',
    'marker-end': 'url(#arrow)',
  })}/>`;
}

function arrows(flow: FileFlow, frame: Frame): string[] {
  const writerBox = new Map(frame.writers.map((box) => [box.id, box]));
  const isLoopBack = (file: string, reader: string) =>
    flow.findings.some((finding) => finding.kind === 'loop-back' && finding.file === file && finding.reader === reader);
  return flow.files.flatMap((entry, index) => {
    const file = frame.files[index];
    if (file === undefined) return [];
    const writers = entry.writtenByFac ? [FAC_WRITER, ...entry.writtenBy] : entry.writtenBy;
    const writes = writers.flatMap((writer) => {
      const box = writerBox.get(writer);
      return box === undefined ? [] : [writeArrow(frame, box, file)];
    });
    const reads = entry.readBy.flatMap((reader) => {
      const box = writerBox.get(reader);
      return box === undefined ? [] : [readArrow(frame, file, { box, loopBack: isLoopBack(entry.file, reader) })];
    });
    return [...writes, ...reads];
  });
}

function description(flow: FileFlow): string {
  return flow.findings.length === 0 ? 'No findings.' : flow.findings.map(findingSummary).join('; ');
}

/** A standalone SVG: fac and the stages in the left column, files in the right; solid writes, dashed reads. */
export function renderFileFlowSvg(flow: FileFlow): string {
  const frame = frameOf(flow);
  const rows = Math.max(frame.writers.length, frame.files.length);
  const width = frame.fileLeft + frame.fileWidth + LAYOUT.margin;
  const height = LAYOUT.margin * 2 + rows * LAYOUT.boxHeight + Math.max(0, rows - 1) * LAYOUT.rowGap;
  const root = attrs({
    xmlns: 'http://www.w3.org/2000/svg',
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'font-family': 'sans-serif',
    fill: SVG_COLOR.text,
  });
  const title = flow.size === null ? 'fac workflow files' : `fac workflow files, size ${flow.size}`;
  return [
    `<svg ${root}>`,
    `<title>${escapeXml(title)}</title>`,
    `<desc>${escapeXml(description(flow))}</desc>`,
    ...ARROW_DEFS,
    `<rect ${attrs({ width: '100%', height: '100%', fill: SVG_COLOR.fill })}/>`,
    ...arrows(flow, frame),
    ...frame.writers.map((box) => boxGroup('stage', box, { x: LAYOUT.margin, width: frame.stageWidth })),
    ...frame.files.map((box) => boxGroup('file', box, { x: frame.fileLeft, width: frame.fileWidth })),
    '</svg>',
    '',
  ].join('\n');
}
