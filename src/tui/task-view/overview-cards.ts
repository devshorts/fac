import type { OverviewLayout } from '../screen-layout.js';
import type { StyledLine } from '../text/styled-text.js';
import type { OverviewCard } from './overview-card-specs.js';
import type { RowRange } from './stage-timeline-view.js';
import type { ArtifactLines, TaskViewModel } from './task-view-model.js';

import { renderMarkdown } from '../text/markdown-lines.js';
import { plainLine, span } from '../text/styled-text.js';
import { wrapSpans } from '../text/word-wrap.js';
import { chatLines } from './chat-lines.js';

/** What one Overview card shows, before it is cut to the rows of the card. */
export interface CardBody {
  readonly lines: readonly StyledLine[];
  /** Dim, after the title. */
  readonly subtitle?: string | undefined;
  /** The row of each selectable link. */
  readonly selectableRows?: readonly number[];
  /** Rows to keep in view until the user scrolls the card. */
  readonly keepVisible?: RowRange | undefined;
}

/** The Overview card bodies, built once per render. */
export type OverviewCards = Readonly<Record<OverviewCard, CardBody>>;

function orEmpty(lines: readonly StyledLine[], emptyText: string): readonly StyledLine[] {
  return lines.length === 0 ? [plainLine(emptyText, 'dim')] : lines;
}

function decisionLines(decisions: readonly string[], width: number): StyledLine[] {
  return decisions.flatMap(decision =>
    wrapSpans([span('+', 'green'), span(` ${decision}`, 'text')], { width, indent: 2 })
  );
}

/** `artifacts`: artifactLines at the card width, computed once by the caller, which also sizes the layout from it. */
export function overviewCards(model: TaskViewModel, layout: OverviewLayout, artifacts: ArtifactLines): OverviewCards {
  const said = model.chat.filter(block => block.kind !== 'thinking');

  const chat = chatLines(said, { width: layout.fullWidth, expandTools: false, dividers: false });

  return {
    brief: { lines: orEmpty(renderMarkdown(model.brief, layout.briefWidth), 'No brief.md yet.') },
    links: artifacts,
    decisions: { lines: orEmpty(decisionLines(model.decisions, layout.fullWidth), 'None yet.') },
    liveChat: { subtitle: model.stagePersona, lines: orEmpty(chat, 'Nothing said yet.') },
  };
}
