import type { TaskView } from '../../engine/engine-contracts.js';
import { Card } from '../card.js';
import { listWindowStart, type DashboardLayout } from '../screen-layout.js';
import type { StyledLine } from '../text/styled-text.js';
import { TextViewport } from '../text/text-viewport.js';
import { taskRowLine } from './task-list-lines.js';

export interface TaskListProps {
  readonly views: readonly TaskView[];
  readonly selectedId: string | undefined;
  readonly showAll: boolean;
  /** Waiting text per row; undefined leaves the column blank. */
  readonly waitingFor: (view: TaskView) => string | undefined;
  readonly layout: DashboardLayout;
}

function rows(props: TaskListProps): StyledLine[] {
  const { views, selectedId, waitingFor, layout } = props;
  const selected = Math.max(views.findIndex((view) => view.task.id === selectedId), 0);
  const start = listWindowStart(selected, views.length, layout.listRows);
  return views.slice(start, start + layout.listRows).map((view) =>
    taskRowLine({ view, waiting: waitingFor(view), selected: view.task.id === selectedId, width: layout.listWidth }),
  );
}

/** The task list sized from the dashboard layout; shows as many rows as fit and keeps the selection in view. */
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
        lines={rows(props)}
        scroll={0}
        height={layout.listRows}
        emptyText="No tasks. Press n to create one."
        position={false}
      />
    </Card>
  );
}
