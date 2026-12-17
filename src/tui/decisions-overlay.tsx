import type { DecisionEntry } from '../tasks/decision-log.js';
import type { PerDecisionCell } from '../views/decision-text.js';
import type { Tone } from './text/theme.js';

import { decisionCells } from '../views/decision-text.js';
import { Card } from './card.js';
import { type OverlayLayout, overlayTextRows } from './screen-layout.js';
import { span, type StyledLine } from './text/styled-text.js';
import { terminalText } from './text/terminal-text.js';
import { TextViewport } from './text/text-viewport.js';
import { clipSpans } from './text/word-wrap.js';

/** The tone of each decisionCells column: when, task, stage, action, who, detail. */
const COLUMN_TONES: PerDecisionCell<Tone> = ['dim', 'bright', 'text', 'cyan', 'dim', 'text'];
const COLUMN_GAP = 2;

export interface DecisionsView {
  /** Tasks with at least one decision, in task id order (numeric: T-999 before T-1000). */
  readonly taskIds: readonly string[];
  /** The active filter; undefined = all tasks, also when the requested task has no entries left. */
  readonly taskId: string | undefined;
  /** Entries the filter keeps, newest first. */
  readonly entries: readonly DecisionEntry[];
}

/** What the overlay shows of `entries`, every task's decisions newest first, filtered to `taskId`. */
export function decisionsView(entries: readonly DecisionEntry[], taskId: string | undefined): DecisionsView {
  const taskIds = [...new Set(entries.map(entry => entry.taskId))].sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true })
  );

  if (taskId === undefined || !taskIds.includes(taskId)) {
    return { taskIds, taskId: undefined, entries };
  }

  return { taskIds, taskId, entries: entries.filter(entry => entry.taskId === taskId) };
}

/** Steps through [all, ...taskIds], wrapping at both ends. */
export function nextDecisionsFilter(
  view: Pick<DecisionsView, 'taskId' | 'taskIds'>,
  delta: -1 | 1
): string | undefined {
  const filters = [undefined, ...view.taskIds];

  return filters[(filters.indexOf(view.taskId) + delta + filters.length) % filters.length];
}

/** One row per entry: the six decisionCells in aligned columns, cut to `width`. */
export function decisionTableLines(entries: readonly DecisionEntry[], width: number): StyledLine[] {
  const rows = entries.map(entry => decisionCells(entry).map(terminalText));

  const widths = COLUMN_TONES.map((_, column) =>
    rows.reduce((widest, row) => Math.max(widest, row[column]?.length ?? 0), 0)
  );

  return rows.map(row => {
    const spans = COLUMN_TONES.map((tone, column) => {
      const cell = row[column] ?? '';
      const last = column === COLUMN_TONES.length - 1;

      return span(last ? cell : cell.padEnd((widths[column] ?? 0) + COLUMN_GAP), tone);
    });

    return { spans: clipSpans(spans, width) };
  });
}

export interface DecisionsOverlayProps {
  readonly view: DecisionsView;
  readonly layout: OverlayLayout;
  /** First visible row, already clamped. */
  readonly scroll: number;
}

/** The decisions of every task, or of the filtered one, under a heading that names the filter. */
export function DecisionsOverlay({ view, layout, scroll }: DecisionsOverlayProps) {
  const height = overlayTextRows(layout, view.entries.length);

  return (
    <Card
      title="Decisions"
      subtitle={`${view.taskId ?? 'all tasks'}, times in UTC`}
      focused={false}
      width={layout.box.width}
      height={layout.box.height}
    >
      <TextViewport
        lines={decisionTableLines(view.entries, layout.width)}
        scroll={scroll}
        height={height}
        emptyText="No decisions yet."
        position={view.entries.length > height}
      />
    </Card>
  );
}
