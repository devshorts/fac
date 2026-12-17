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
  /** What the widget shows, as one sentence. */
  readonly shows: string;
  /** The screen's layout must hold this widget. */
  readonly required: boolean;
  /** May be in a tab with others like it; any other task view widget needs a tab of its own. */
  readonly sharesTab?: boolean;
  /** The first view is the default. */
  readonly views: readonly [WidgetView, ...WidgetView[]];
}

export type WidgetCatalog = Readonly<Record<WidgetId, WidgetSpec>>;

function overviewCard(shows: string): WidgetSpec {
  return {
    screen: 'taskView',
    shows,
    required: false,
    sharesTab: true,
    views: [{ name: 'card', minColumns: 24, minRows: 4 }],
  };
}

function textTab(shows: string): WidgetSpec {
  return { screen: 'taskView', shows, required: false, views: [{ name: 'text', minColumns: 30, minRows: 4 }] };
}

export const WIDGETS: WidgetCatalog = {
  'task-list': {
    screen: 'dashboard',
    shows: 'The tasks that need you or run, then the queue, then done tasks, as a flat list or a graph.',
    required: true,
    views: [{ name: 'list', minColumns: 30, minRows: DASHBOARD_LIST_MIN_ROWS, defaultRows: defaultListRows }],
  },
  'task-detail': {
    screen: 'dashboard',
    shows: 'The state of the selected task, its gate questions and the prompt to message its agent.',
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
  'stage-times': overviewCard('How long each stage took and what it cost, with a bar split by run.'),
  'sent-back': overviewCard('Why the task last went back to an earlier stage.'),
  now: overviewCard('What runs now, with the run count and tokens of the current stage.'),
  changes: overviewCard('The files the task changed so far, with their added and removed lines.'),
  links: overviewCard(
    'The pull request, branch, design files and other links, then the task size, agent session and cost.'
  ),
  decisions: overviewCard('The decisions made on the task so far, oldest first.'),
  'brief-card': overviewCard('The first paragraph of the brief.'),
  chat: {
    screen: 'taskView',
    shows: 'The whole conversation with the agents, oldest first, and the message input.',
    required: true,
    views: [{ name: 'conversation', minColumns: 30, minRows: 6 }],
  },
  brief: textTab('The whole brief, rendered as markdown.'),
  context: {
    screen: 'taskView',
    shows: 'The task files each stage writes for the next ones, with a reader for the selected one.',
    required: false,
    views: [{ name: 'reader', minColumns: 40, minRows: 5 }],
  },
  files: {
    screen: 'taskView',
    shows: 'The files the task changed against its base branch, with the diff of the selected one.',
    required: false,
    views: [{ name: 'diff', minColumns: 40, minRows: 9 }],
  },
  log: textTab('The output of the latest run.'),
};

/** The view the pane names, else the widget's default. */
export function paneView(
  pane: { readonly widget: WidgetId; readonly view?: string },
  catalog: WidgetCatalog
): WidgetView {
  const { views } = catalog[pane.widget];

  return views.find(view => view.name === pane.view) ?? views[0];
}
