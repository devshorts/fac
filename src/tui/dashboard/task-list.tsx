import type { TaskView } from '../../engine/engine-contracts.js';
import type { DashboardRow } from '../../views/task-order.js';
import { Card } from '../card.js';
import type { DashboardLayout } from '../screen-layout.js';
import { plainLine, type StyledLine } from '../text/styled-text.js';
import { TextViewport } from '../text/text-viewport.js';
import { taskRowLine } from './task-list-lines.js';
import { taskListWindow } from './task-list-window.js';

export interface TaskListProps {
  readonly rows: readonly DashboardRow[];
  readonly selectedId: string | undefined;
  readonly showAll: boolean;
  /** Waiting text per row; undefined leaves the column blank. */
  readonly waitingFor: (view: TaskView) => string | undefined;
  readonly layout: DashboardLayout;
}

function listLines(props: TaskListProps): StyledLine[] {
  const { rows, selectedId, waitingFor, layout } = props;
  const selected = Math.max(
    rows.findIndex((row) => row.view.task.id === selectedId),
    0,
  );
  return taskListWindow(rows, selected, layout.listRows).map((entry) => {
    if (entry.kind === 'heading') return plainLine(entry.text, 'dim');
    const { row } = entry;
    return taskRowLine({ row, waiting: waitingFor(row.view), selected: row.view.task.id === selectedId, width: layout.listWidth });
  });
}

/**
 * The task list sized from the dashboard layout: active tasks, then the numbered queue, then done tasks, each later
 * group under a dim heading. Shows as many lines as fit and keeps the selection in view.
 */
export function TaskList(props: TaskListProps) {
  const { layout, showAll } = props;
  return (
    <Card
      title={`Tasks${showAll ? ' (all)' : ''}`}
      headingTone="muted"
      focused={false}
      width={layout.list.width}
      height={layout.list.height}
    >
      <TextViewport
        lines={listLines(props)}
        scroll={0}
        height={layout.listRows}
        emptyText="No tasks. Press n to create one."
        position={false}
      />
    </Card>
  );
}
