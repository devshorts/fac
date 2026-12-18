import type { CardEdge } from '../card.js';
import type { SplitDirection, UiLayout } from '../layout/layout-schema.js';

import { clamp } from '../clamp.js';
import { DEFAULT_LAYOUT } from '../layout/default-layout.js';
import { type DividerBox, type PaneBox, screenBoxes } from '../layout/screen-boxes.js';
import { type WidgetCatalog, type WidgetId, WIDGETS, type WidgetView } from '../layout/widget-catalog.js';
import {
  type Box,
  BOX_CHROME_ROWS,
  CARD_CHROME_ROWS,
  DASHBOARD_CHROME_ROWS,
  DASHBOARD_DETAIL_MIN_ROWS,
  DASHBOARD_LIST_MIN_ROWS,
  DASHBOARD_STACK_MIN_ROWS,
  dashboardBodyRows,
  innerWidth,
  type TerminalSize,
} from '../screen-layout.js';

/** From this many terminal rows a detail beside the list shows. */
const DASHBOARD_ROW_MIN_ROWS = DASHBOARD_DETAIL_MIN_ROWS + DASHBOARD_CHROME_ROWS;

export interface DashboardLayout {
  /** How the panes are drawn: a row too narrow for both is a column. */
  readonly arrangement: 'list-only' | SplitDirection;
  /** The list is left of, or above, the detail. */
  readonly listFirst: boolean;
  /** Terminal columns. */
  readonly columns: number;
  readonly list: Box;
  /** No rows tall when only the list shows. */
  readonly detail: Box;
  /** Task rows shown: list.height - 3 (borders, "Tasks" heading). */
  readonly listRows: number;
  /** Text widths inside the boxes: width - 4 (border + paddingX 1). */
  readonly listWidth: number;
  readonly detailWidth: number;
  /** detail.height - 2, or 0 when only the list shows. */
  readonly detailRows: number;
  /** Undefined when only the list shows, and when a row is drawn as a column. */
  readonly divider: DividerBox | undefined;
  /** Terminal rows from which the detail shows. */
  readonly rowsForDetail: number;
}

/** WIDGETS, with a list tall enough for `runningLines` list lines, as far as the detail's minimum allows. */
function catalogFor(bodyRows: number, runningLines: number): WidgetCatalog {
  const tallestList = Math.max(bodyRows - DASHBOARD_DETAIL_MIN_ROWS, DASHBOARD_LIST_MIN_ROWS);
  const minRows = clamp(runningLines + CARD_CHROME_ROWS, DASHBOARD_LIST_MIN_ROWS, tallestList);
  const taskList = WIDGETS['task-list'];
  const [first, ...others] = taskList.views;
  const raised = (view: WidgetView): WidgetView => ({ ...view, minRows });

  return { ...WIDGETS, 'task-list': { ...taskList, views: [raised(first), ...others.map(raised)] } };
}

function boxOf(panes: readonly PaneBox[], widget: WidgetId): Box {
  const pane = panes.find(candidate => candidate.widget === widget);
  if (pane === undefined) {
    throw new Error(`The dashboard layout has no ${widget} pane.`);
  }

  return pane.box;
}

/** How two placed panes lie: stacked when they share a left edge, side by side otherwise. */
function arrangementOf({ list, detail }: { readonly list: Box; readonly detail: Box }): SplitDirection {
  return list.x === detail.x ? 'column' : 'row';
}

interface DashboardLayoutOptions {
  /** Defaults to DEFAULT_LAYOUT. */
  readonly layout?: UiLayout;
  /** List lines the running tasks need; defaults to 0. */
  readonly runningLines?: number;
  /** Terminal rows drawn between the panes and the status row; they do not count against rowsForDetail. Defaults
   * to 0. */
  readonly reservedRows?: number;
}

/** The panes of the layout's dashboard; only the list in a terminal too short for the detail. */
export function dashboardLayout(
  size: TerminalSize,
  { layout = DEFAULT_LAYOUT, runningLines = 0, reservedRows = 0 }: DashboardLayoutOptions = {}
): DashboardLayout {
  const { columns, rows } = size;
  const paneSize = { columns, rows: Math.max(rows - reservedRows, 0) };
  const bodyRows = dashboardBodyRows(paneSize.rows);
  const catalog = catalogFor(bodyRows, runningLines);
  const { panes, dividers } = screenBoxes({ layout, screen: 'dashboard', size: paneSize, catalog });
  const placed = { list: boxOf(panes, 'task-list'), detail: boxOf(panes, 'task-detail') };
  const direction = arrangementOf(placed);
  const rowsForDetail = direction === 'column' ? DASHBOARD_STACK_MIN_ROWS : DASHBOARD_ROW_MIN_ROWS;
  const detailShown = rows >= rowsForDetail;

  const { list, detail } = detailShown
    ? placed
    : {
        list: { x: 0, y: 0, width: columns, height: bodyRows },
        detail: { x: 0, y: bodyRows, width: columns, height: 0 },
      };

  return {
    arrangement: detailShown ? direction : 'list-only',
    listFirst: list.x < detail.x || list.y < detail.y,
    columns,
    list,
    detail,
    listRows: Math.max(list.height - CARD_CHROME_ROWS, 0),
    listWidth: innerWidth(list.width),
    detailWidth: innerWidth(detail.width),
    detailRows: Math.max(detail.height - BOX_CHROME_ROWS, 0),
    divider: detailShown ? dividers[0] : undefined,
    rowsForDetail,
  };
}

/** The side of a pane that lies on the divider. */
export function dividerEdge(
  { arrangement, listFirst }: Pick<DashboardLayout, 'arrangement' | 'listFirst'>,
  pane: 'detail' | 'list'
): CardEdge {
  const isFirst = (pane === 'list') === listFirst;
  if (arrangement === 'row') {
    return isFirst ? 'right' : 'left';
  }

  return isFirst ? 'bottom' : 'top';
}
