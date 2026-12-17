import type { WidgetId } from '../layout/widget-catalog.js';

interface OverviewCardSpec {
  readonly id: string;
  /** The card's pane in the layout tree. */
  readonly widget: WidgetId;
  readonly title: string;
  /** Outer rows, borders included. */
  readonly minRows: number;
  /** Gets the rows it wants before other cards grow, then the leftover rows of its stack or page. */
  readonly fills: boolean;
  /** Starts at the bottom and follows new lines. */
  readonly follows: boolean;
}

export const OVERVIEW_CARD_SPECS = [
  { id: 'stageTimes', widget: 'stage-times', title: 'Stage times', minRows: 9, fills: true, follows: false },
  { id: 'sentBack', widget: 'sent-back', title: 'Sent back reason', minRows: 5, fills: false, follows: false },
  { id: 'now', widget: 'now', title: 'Now', minRows: 5, fills: false, follows: false },
  { id: 'changes', widget: 'changes', title: 'Changes', minRows: 5, fills: false, follows: false },
  { id: 'links', widget: 'links', title: 'Links', minRows: 5, fills: false, follows: false },
  { id: 'decisions', widget: 'decisions', title: 'Decisions', minRows: 5, fills: false, follows: true },
  { id: 'brief', widget: 'brief-card', title: 'Brief', minRows: 5, fills: false, follows: false },
] as const satisfies readonly OverviewCardSpec[];

export type OverviewCard = (typeof OVERVIEW_CARD_SPECS)[number]['id'];

/** One value per Overview card, made from its spec. */
export function perCard<T>(
  valueOf: (spec: OverviewCardSpec & { readonly id: OverviewCard }) => T
): Readonly<Record<OverviewCard, T>> {
  // Object.fromEntries types its keys as string; OverviewCard is the ids of this same table, so none is missing.
  return Object.fromEntries(OVERVIEW_CARD_SPECS.map(spec => [spec.id, valueOf(spec)])) as Record<OverviewCard, T>;
}
