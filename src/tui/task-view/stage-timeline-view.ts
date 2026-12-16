import type { StageTimeline } from '../../views/stage-timeline.js';
import type { StyledLine } from '../text/styled-text.js';

/** Indexes into a list of lines, both included. */
export interface RowRange {
  readonly first: number;
  readonly last: number;
}

export interface StageTimelineDrawing {
  /** Every line fits `columns`; there may be more lines than `rows`, and the card scrolls. */
  readonly lines: readonly StyledLine[];
  /** What the card keeps in view until the user scrolls it; undefined: start at the top. */
  readonly currentRows: RowRange | undefined;
}

/** One way to draw a stage timeline. It reads only the timeline and the size, so another way is another class. */
export interface StageTimelineView {
  draw(timeline: StageTimeline, size: { readonly columns: number; readonly rows: number }): StageTimelineDrawing;
}
