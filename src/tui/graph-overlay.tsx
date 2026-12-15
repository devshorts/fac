import type { GraphTextLine } from '../graph/graph-text.js';
import { Card } from './card.js';
import type { helpLayout } from './screen-layout.js';
import { span, type StyledLine } from './text/styled-text.js';
import { TextViewport } from './text/text-viewport.js';
import type { Tone } from './text/theme.js';
import { clipSpans } from './text/word-wrap.js';

const TONES: Record<GraphTextLine['tone'], Tone> = { normal: 'text', dim: 'dim', highlight: 'bright' };

export type OverlayLayout = ReturnType<typeof helpLayout>;

/** The `fac graph` tree as styled lines, each cut to `width` so the tree never wraps. */
export function graphLines(lines: readonly GraphTextLine[], width: number): StyledLine[] {
  return lines.map((line) => ({ spans: clipSpans([span(line.text, TONES[line.tone], { bold: line.tone === 'highlight' })], width) }));
}

/** Tree rows the overlay shows; one row goes to the position line when the tree overflows. */
export function graphViewportLines(layout: OverlayLayout, lineCount: number): number {
  return lineCount > layout.viewport ? Math.max(layout.viewport - 1, 0) : layout.viewport;
}

export interface GraphOverlayProps {
  readonly lines: readonly GraphTextLine[];
  readonly layout: OverlayLayout;
  /** First visible line, already clamped. */
  readonly scroll: number;
}

/** The workflow tree in the ? overlay's frame; a position line appears only when the tree overflows. */
export function GraphOverlay({ lines, layout, scroll }: GraphOverlayProps) {
  const height = graphViewportLines(layout, lines.length);
  return (
    <Card focused={false} width={layout.box.width} height={layout.box.height}>
      <TextViewport
        lines={graphLines(lines, layout.width)}
        scroll={scroll}
        height={height}
        emptyText=""
        position={lines.length > layout.viewport}
      />
    </Card>
  );
}
