interface OverviewCardSpec {
  readonly id: string;
  readonly title: string;
  /** Starts at the bottom and follows new lines. */
  readonly follows: boolean;
}

/** In focus order. */
export const OVERVIEW_CARD_SPECS = [
  { id: 'brief', title: 'Brief', follows: false },
  { id: 'links', title: 'Artifacts', follows: false },
  { id: 'decisions', title: 'Decisions', follows: true },
  { id: 'liveChat', title: 'Live chat', follows: true },
] as const satisfies readonly OverviewCardSpec[];

export type OverviewCard = (typeof OVERVIEW_CARD_SPECS)[number]['id'];

/** One value per Overview card, made from its spec. */
export function perCard<T>(
  valueOf: (spec: OverviewCardSpec & { readonly id: OverviewCard }) => T
): Readonly<Record<OverviewCard, T>> {
  return Object.fromEntries(OVERVIEW_CARD_SPECS.map(spec => [spec.id, valueOf(spec)])) as Record<OverviewCard, T>;
}
