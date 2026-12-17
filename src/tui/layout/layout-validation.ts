import { issuePath } from '../../config/zod-issues.js';
import { isJsonObject } from '../../json/json-object.js';
import { type UiLayout, UiLayoutSchema } from './layout-schema.js';
import { childPath, nodeFieldPath, tabNodePath } from './node-path.js';
import { type ScreenId, WIDGET_IDS, type WidgetCatalog, type WidgetId, WIDGETS } from './widget-catalog.js';

export interface LayoutIssue {
  /** Dotted, as `taskView.children.0.node`; empty for the whole layout. */
  readonly path: string;
  readonly message: string;
}

/** The typed layout, or every problem found: at least one. */
export type LayoutResult =
  { readonly ok: false; readonly issues: readonly LayoutIssue[] } | { readonly ok: true; readonly layout: UiLayout };

const SCREENS: readonly ScreenId[] = ['dashboard', 'taskView'];
const MAX_NESTING = 64;

/** Never throws on bad data: every problem becomes an issue. */
export function validateLayout(raw: unknown, catalog: WidgetCatalog = WIDGETS): LayoutResult {
  if (isNestedTooDeep(raw)) {
    return { ok: false, issues: [{ path: '', message: `nested more than ${MAX_NESTING} levels deep` }] };
  }

  const parsed = UiLayoutSchema.safeParse(raw);
  const shapeIssues = (parsed.error?.issues ?? []).map(({ path, message }) => ({ path: issuePath(path), message }));
  // Not a zod refinement: zod skips those once a field has the wrong type, which would hide these problems.
  const issues = [...shapeIssues, ...widgetIssues(raw, catalog)];

  return parsed.success && issues.length === 0 ? { ok: true, layout: parsed.data } : { ok: false, issues };
}

/** Walks level by level, so a value that contains itself ends the walk at the limit. */
function isNestedTooDeep(raw: unknown): boolean {
  let level = new Set([raw].filter(isObject));

  for (let depth = 0; depth < MAX_NESTING && level.size > 0; depth += 1) {
    level = new Set([...level].flatMap(value => Object.values(value) as unknown[]).filter(isObject));
  }

  return level.size > 0;
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

interface PlacedWidget {
  readonly path: string;
  readonly widget: WidgetId;
  readonly view: unknown;
}

function widgetIssues(raw: unknown, catalog: WidgetCatalog): LayoutIssue[] {
  if (!isJsonObject(raw)) {
    return [];
  }

  return SCREENS.filter(screen => isJsonObject(raw[screen])).flatMap(screen => {
    const placed = placedWidgets(raw[screen], screen);

    return [
      ...placed.flatMap((pane, index) => placementIssues(pane, { screen, earlier: placed.slice(0, index), catalog })),
      ...placed.flatMap(pane => viewIssues(pane, catalog)),
      ...missingWidgetIssues(screen, placed, catalog),
      ...(screen === 'taskView' ? sharedTabIssues(raw[screen], screen, catalog) : []),
    ];
  });
}

/** Every known widget at or below `node`, found by field name so that a wrong `type` hides none. */
function placedWidgets(node: unknown, path: string): PlacedWidget[] {
  if (!isJsonObject(node)) {
    return [];
  }
  const { widget, view } = node;
  const children = Array.isArray(node.children) ? (node.children as unknown[]) : [];

  return [
    ...(isWidgetId(widget) ? [{ path, widget, view }] : []),
    ...placedWidgets(node.node, nodeFieldPath(path)),
    ...children.flatMap((child, index) => placedWidgets(child, childPath(path, index))),
  ];
}

function isWidgetId(value: unknown): value is WidgetId {
  return (WIDGET_IDS as readonly unknown[]).includes(value);
}

function placementIssues(
  { path, widget }: PlacedWidget,
  context: { screen: ScreenId; earlier: readonly PlacedWidget[]; catalog: WidgetCatalog }
): LayoutIssue[] {
  const { screen, earlier, catalog } = context;
  const home = catalog[widget].screen;
  if (home !== screen) {
    return [{ path: `${path}.widget`, message: `"${widget}" belongs to ${home}, not ${screen}` }];
  }

  const first = earlier.find(pane => pane.widget === widget);
  if (first === undefined) {
    return [];
  }

  return [{ path: `${path}.widget`, message: `"${widget}" is already on ${screen}, at ${first.path}` }];
}

function viewIssues({ path, widget, view }: PlacedWidget, catalog: WidgetCatalog): LayoutIssue[] {
  const names = catalog[widget].views.map(known => known.name);
  if (typeof view !== 'string' || names.includes(view)) {
    return [];
  }

  return [{ path: `${path}.view`, message: `"${widget}" has no view "${view}"; its views: ${names.join(', ')}` }];
}

/** The root node of each tab; a root without tabs is one tab. */
function tabRoots(root: unknown, screen: ScreenId): { readonly path: string; readonly node: unknown }[] {
  if (!isJsonObject(root) || root.type !== 'tabs') {
    return [{ path: screen, node: root }];
  }
  const tabs = Array.isArray(root.children) ? (root.children as unknown[]) : [];

  return tabs.map((tab, index) => ({
    path: tabNodePath(screen, index),
    node: isJsonObject(tab) ? tab.node : undefined,
  }));
}

/** At most one issue for each tab. */
function sharedTabIssues(root: unknown, screen: ScreenId, catalog: WidgetCatalog): LayoutIssue[] {
  return tabRoots(root, screen).flatMap(({ path, node }) => {
    const widgets = placedWidgets(node, path).map(pane => pane.widget);
    const view = widgets.find(widget => catalog[widget].screen === screen && catalog[widget].sharesTab !== true);

    return view === undefined || widgets.length === 1
      ? []
      : [{ path, message: `"${view}" needs a tab of its own; only Overview cards share a tab` }];
  });
}

function missingWidgetIssues(screen: ScreenId, placed: readonly PlacedWidget[], catalog: WidgetCatalog): LayoutIssue[] {
  const required = WIDGET_IDS.filter(id => catalog[id].required && catalog[id].screen === screen);
  const missing = required.filter(id => !placed.some(pane => pane.widget === id));

  return missing.map(id => ({ path: screen, message: `${screen} needs the widget "${id}"` }));
}
