import { Box } from 'ink';

import type { GraphTextLine } from '../graph/graph-text.js';
import { Card } from './card.js';
import type { helpLayout } from './screen-layout.js';
import { StyledLineText } from './text/styled-line.js';
import { span, type StyledLine } from './text/styled-text.js';
import { TextViewport } from './text/text-viewport.js';
import type { Tone } from './text/theme.js';
import { clipSpans } from './text/word-wrap.js';

const GRAPH_TAB_IDS = ['workflow', 'files'] as const;

export type GraphTab = (typeof GRAPH_TAB_IDS)[number];

const TONES: Record<GraphTextLine['tone'], Tone> = { normal: 'text', dim: 'dim', highlight: 'bright' };

/** Rows above the tree: the tab strip. */
const TAB_STRIP_ROWS = 1;

export type OverlayLayout = ReturnType<typeof helpLayout>;

/** The tab after this one, wrapping from the last to the first. */
export function otherGraphTab(tab: GraphTab): GraphTab {
  const next = (GRAPH_TAB_IDS.indexOf(tab) + 1) % GRAPH_TAB_IDS.length;
  return GRAPH_TAB_IDS[next] ?? tab;
}

/** Both tab labels on one row; the active one filled cyan and bold, the other dim. */
export function graphTabStrip(active: GraphTab): StyledLine {
  return {
    spans: GRAPH_TAB_IDS.flatMap((id, index) => [
      ...(index === 0 ? [] : [span(' ', 'dim')]),
      id === active ? span(` ${id} `, 'ink', { background: 'cyan', bold: true }) : span(` ${id} `, 'dim'),
    ]),
  };
}

/** The `fac graph` tree as styled lines, each cut to `width` so the tree never wraps. */
export function graphLines(lines: readonly GraphTextLine[], width: number): StyledLine[] {
  return lines.map((line) => ({ spans: clipSpans([span(line.text, TONES[line.tone], { bold: line.tone === 'highlight' })], width) }));
}

/** Tree rows under the tab strip; one row goes to the position line when the tree overflows. */
export function graphViewportLines(layout: OverlayLayout, lineCount: number): number {
  const rows = Math.max(layout.viewport - TAB_STRIP_ROWS, 0);
  return lineCount > rows ? Math.max(rows - 1, 0) : rows;
}

export interface GraphOverlayProps {
  readonly tab: GraphTab;
  /** Lines of the active tab. */
  readonly lines: readonly GraphTextLine[];
  readonly layout: OverlayLayout;
  /** First visible line, already clamped. */
  readonly scroll: number;
}

/** The `fac graph` and `fac graph --files` trees under a tab strip; a position line appears only when the tree overflows. */
export function GraphOverlay({ tab, lines, layout, scroll }: GraphOverlayProps) {
  const height = graphViewportLines(layout, lines.length);
  return (
    <Card focused={false} width={layout.box.width} height={layout.box.height}>
      <Box flexDirection="column">
        <StyledLineText line={graphTabStrip(tab)} />
        <TextViewport
          lines={graphLines(lines, layout.width)}
          scroll={scroll}
          height={height}
          emptyText=""
          position={lines.length > height}
        />
      </Box>
    </Card>
  );
}
