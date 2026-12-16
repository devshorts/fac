interface OverviewCardSpec {
  readonly id: string;
  readonly title: string;
  /** Where the card goes in a terminal wide enough for two columns. */
  readonly column: 'left' | 'right';
  /** Outer rows, borders included. */
  readonly minRows: number;
  /** Gets the rows it wants before other cards grow, then the leftover rows of its column or page. */
  readonly fills: boolean;
  /** Starts at the bottom and follows new lines. */
  readonly follows: boolean;
}

/** In focus order. */
export const OVERVIEW_CARD_SPECS = [
  { id: 'stageTimes', title: 'Stage times', column: 'left', minRows: 9, fills: true, follows: false },
  { id: 'sentBack', title: 'Sent back reason', column: 'left', minRows: 5, fills: false, follows: false },
  { id: 'now', title: 'Now', column: 'right', minRows: 5, fills: false, follows: false },
  { id: 'changes', title: 'Changes', column: 'right', minRows: 5, fills: false, follows: false },
  { id: 'links', title: 'Links', column: 'right', minRows: 5, fills: false, follows: false },
  { id: 'decisions', title: 'Decisions', column: 'right', minRows: 5, fills: false, follows: true },
  { id: 'brief', title: 'Brief', column: 'right', minRows: 5, fills: false, follows: false },
] as const satisfies readonly OverviewCardSpec[];

export type OverviewCard = (typeof OVERVIEW_CARD_SPECS)[number]['id'];

/** One value per Overview card, made from its spec. */
export function perCard<T>(
  valueOf: (spec: OverviewCardSpec & { readonly id: OverviewCard }) => T
): Readonly<Record<OverviewCard, T>> {
  // Object.fromEntries types its keys as string; OverviewCard is the ids of this same table, so none is missing.
  return Object.fromEntries(OVERVIEW_CARD_SPECS.map(spec => [spec.id, valueOf(spec)])) as Record<OverviewCard, T>;
}
