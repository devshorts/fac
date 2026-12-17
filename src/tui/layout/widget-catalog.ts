import { DASHBOARD_DETAIL_MIN_ROWS, DASHBOARD_LIST_MIN_ROWS, defaultListRows } from '../screen-layout.js';

/** Also the keys of UiLayout. */
export type ScreenId = 'dashboard' | 'taskView';

export const WIDGET_IDS = [
  'task-list',
  'task-detail',
  'stage-times',
  'sent-back',
  'now',
  'changes',
  'links',
  'decisions',
  'brief-card',
  'chat',
  'brief',
  'context',
  'files',
  'log',
] as const;
export type WidgetId = (typeof WIDGET_IDS)[number];

/** One way to draw a widget. Sizes are outer cells, borders included. */
export interface WidgetView {
  readonly name: string;
  readonly minColumns: number;
  readonly minRows: number;
  /** Columns the pane takes of `columns` when its split has no ratio. */
  readonly defaultColumns?: (columns: number) => number;
  /** Rows the pane takes of `rows` when its split has no ratio or is stacked; at most half the split. */
  readonly defaultRows?: (rows: number) => number;
}

export interface WidgetSpec {
  readonly screen: ScreenId;
  /** The screen's layout must hold this widget. */
  readonly required: boolean;
  /** May be in a tab with others like it; any other task view widget needs a tab of its own. */
  readonly sharesTab?: boolean;
  /** The first view is the default. */
  readonly views: readonly [WidgetView, ...WidgetView[]];
}

export type WidgetCatalog = Readonly<Record<WidgetId, WidgetSpec>>;

const OVERVIEW_CARD: WidgetSpec = {
  screen: 'taskView',
  required: false,
  sharesTab: true,
  views: [{ name: 'card', minColumns: 24, minRows: 4 }],
};

const TEXT_TAB: WidgetSpec = {
  screen: 'taskView',
  required: false,
  views: [{ name: 'text', minColumns: 30, minRows: 4 }],
};

export const WIDGETS: WidgetCatalog = {
  'task-list': {
    screen: 'dashboard',
    required: true,
    views: [{ name: 'list', minColumns: 30, minRows: DASHBOARD_LIST_MIN_ROWS, defaultRows: defaultListRows }],
  },
  'task-detail': {
    screen: 'dashboard',
    required: true,
    views: [
      {
        name: 'fields',
        minColumns: 40,
        minRows: DASHBOARD_DETAIL_MIN_ROWS,
        defaultColumns: columns => Math.round(columns * (columns >= 200 ? 0.6 : 0.55)),
      },
    ],
  },
  'stage-times': OVERVIEW_CARD,
  'sent-back': OVERVIEW_CARD,
  now: OVERVIEW_CARD,
  changes: OVERVIEW_CARD,
  links: OVERVIEW_CARD,
  decisions: OVERVIEW_CARD,
  'brief-card': OVERVIEW_CARD,
  chat: {
    screen: 'taskView',
    required: true,
    views: [{ name: 'conversation', minColumns: 30, minRows: 6 }],
  },
  brief: TEXT_TAB,
  context: {
    screen: 'taskView',
    required: false,
    views: [{ name: 'reader', minColumns: 40, minRows: 5 }],
  },
  files: {
    screen: 'taskView',
    required: false,
    views: [{ name: 'diff', minColumns: 40, minRows: 9 }],
  },
  log: TEXT_TAB,
};

/** The view the pane names, else the widget's default. */
export function paneView(
  pane: { readonly widget: WidgetId; readonly view?: string },
  catalog: WidgetCatalog
): WidgetView {
  const { views } = catalog[pane.widget];

  return views.find(view => view.name === pane.view) ?? views[0];
}
