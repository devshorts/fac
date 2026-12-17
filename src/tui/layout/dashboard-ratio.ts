import type { SplitRatio } from '../screen-layout.js';
import type { UiPreferences, UiPreferencesStore } from '../ui-preferences.js';
import type { SplitDirection, SplitNode, UiLayout } from './layout-schema.js';

/** The preference that holds the list's share of a dashboard split in each direction. */
const PREFERENCE_OF: Readonly<Record<SplitDirection, keyof UiPreferences>> = {
  row: 'dashboardSplit',
  column: 'dashboardStackedSplit',
};

/** Turns the list's share into the first child's, and back. */
function listShareOf({ children: [first] }: SplitNode, ratio: SplitRatio): SplitRatio {
  const listFirst = first.type === 'pane' && first.widget === 'task-list';

  return ratio === undefined || listFirst ? ratio : 1 - ratio;
}

/** The tree with the ratio of its dashboard split set; undefined removes it. A pane root is returned as it is. */
export function withDashboardRatio(layout: UiLayout, ratio: SplitRatio): UiLayout {
  const { dashboard } = layout;
  if (dashboard.type === 'pane' || dashboard.ratio === ratio) {
    return layout;
  }
  const { ratio: _replaced, ...split } = dashboard;

  return { ...layout, dashboard: ratio === undefined ? split : { ...split, ratio } };
}

/** The ratio of the dashboard split; undefined when it has none or the root is a pane. */
export function dashboardRatio({ dashboard }: UiLayout): SplitRatio {
  return dashboard.type === 'split' ? dashboard.ratio : undefined;
}

/** The tree with the saved ratio for its direction, which replaces the split's own. */
export function withSavedRatio(layout: UiLayout, preferences: UiPreferencesStore): UiLayout {
  const { dashboard } = layout;
  if (dashboard.type === 'pane') {
    return layout;
  }
  const share = preferences.load()[PREFERENCE_OF[dashboard.direction]];

  return share === undefined ? layout : withDashboardRatio(layout, listShareOf(dashboard, share));
}

/**
 * Writes the ratio of `moved` to the key of its direction and keeps the other keys; clears the key when `source`, the
 * tree without a saved ratio, has the same ratio. Throws when it cannot write.
 */
export function saveDashboardRatio(moved: UiLayout, source: UiLayout, preferences: UiPreferencesStore): void {
  const { dashboard } = moved;
  if (dashboard.type === 'pane') {
    return;
  }
  const ratio = dashboard.ratio === dashboardRatio(source) ? undefined : dashboard.ratio;

  preferences.save({ ...preferences.load(), [PREFERENCE_OF[dashboard.direction]]: listShareOf(dashboard, ratio) });
}
