import type { ToolTimingRow } from '../../views/tool-timing.js';

import { formatToolDuration } from '../../views/duration-label.js';
import { displayWidth, padToWidth } from '../text/display-width.js';
import { span, type StyledLine } from '../text/styled-text.js';
import { terminalText } from '../text/terminal-text.js';
import { truncateSpans } from '../text/word-wrap.js';

export const NO_TOOL_CALLS = 'No tool calls yet.';
export const NO_TOOL_CALLS_MATCH = 'No tool calls match.';

const DURATION_COLUMNS = 7;
const GAP = '  ';

/** One row per tool call: the duration right-aligned, the stage, then the summary, clipped to `width`. */
export function timingLines(rows: readonly ToolTimingRow[], width: number): StyledLine[] {
  const stageWidth = Math.max(0, ...rows.map(row => displayWidth(row.stage)));

  return rows.map(row => {
    const duration = row.durationMs === undefined ? '-' : formatToolDuration(row.durationMs);
    const head = `${duration.padStart(DURATION_COLUMNS)}${GAP}${padToWidth(row.stage, stageWidth)}${GAP}`;

    return { spans: truncateSpans([span(head, 'dim'), span(terminalText(row.summary), 'text')], width) };
  });
}

/** What the panel says when it lists no rows. */
export function timingEmptyText(search: string): string {
  return search === '' ? NO_TOOL_CALLS : NO_TOOL_CALLS_MATCH;
}
