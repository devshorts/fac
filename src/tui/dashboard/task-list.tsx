import type { TaskView } from '../../engine/engine-contracts.js';
import type { DashboardRow } from '../../views/task-order.js';
import type { DashboardLayout } from '../screen-layout.js';

import { Card } from '../card.js';
import { useKeyBindings } from '../key-bindings-context.js';
import { plainLine, type StyledLine } from '../text/styled-text.js';
import { TextViewport } from '../text/text-viewport.js';
import { truncateText } from '../text/word-wrap.js';
import { taskRowColumns, taskRowEntries, taskRowLine } from './task-list-lines.js';
import { taskListWindow } from './task-list-window.js';

export interface TaskListProps {
  readonly rows: readonly DashboardRow[];
  readonly selectedId: string | undefined;
  readonly showAll: boolean;
  /** The text `rows` are filtered by; empty when they are not. */
  readonly search: string;
  /** Waiting text of a row with no question count; undefined leaves the column blank. */
  readonly waitingFor: (view: TaskView) => string | undefined;
  readonly layout: DashboardLayout;
  /** Highlight the bottom border: the divider is grabbed. */
  readonly dividerActive: boolean;
}

function listLines(props: TaskListProps): StyledLine[] {
  const { rows, selectedId, waitingFor, layout } = props;

  const selected = Math.max(
    rows.findIndex(row => row.view.task.id === selectedId),
    0
  );

  const entries = taskRowEntries(rows, waitingFor);
  const columns = taskRowColumns(entries, layout.listWidth);

  return taskListWindow(rows, selected, layout.listRows).map(line => {
    if (line.kind === 'heading') {
      return plainLine(line.text, 'dim');
    }
    const { row } = line;

    return taskRowLine({
      row,
      waiting: entries[line.index]?.waiting,
      selected: row.view.task.id === selectedId,
      width: layout.listWidth,
      columns,
    });
  });
}

function listTitle(showAll: boolean, search: string): string {
  return `Tasks${showAll ? ' (all)' : ''}${search.length === 0 ? '' : ` matching "${search}"`}`;
}

function noMatchText(search: string, width: number): string {
  return truncateText(`No task matches "${search}".`, width);
}

function noTasksText(newTaskKey: string | undefined): string {
  return newTaskKey === undefined
    ? 'No tasks. Run fac new to create one.'
    : `No tasks. Press ${newTaskKey} to create one.`;
}

/**
 * The task list sized from the dashboard layout: active tasks, then the numbered queue, then done tasks, each later
 * group under a dim heading. Shows as many lines as fit and keeps the selection in view.
 */
export function TaskList(props: TaskListProps) {
  const { layout, showAll, search, dividerActive } = props;
  const keys = useKeyBindings();

  return (
    <Card
      title={listTitle(showAll, search)}
      headingTone="muted"
      focused={false}
      width={layout.list.width}
      height={layout.list.height}
      highlightEdge={dividerActive ? 'bottom' : undefined}
    >
      <TextViewport
        lines={listLines(props)}
        scroll={0}
        height={layout.listRows}
        emptyText={
          search.length === 0 ? noTasksText(keys.firstKey('new', 'dashboard')) : noMatchText(search, layout.listWidth)
        }
        position={false}
      />
    </Card>
  );
}
