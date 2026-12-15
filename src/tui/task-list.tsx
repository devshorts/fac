import { Box } from 'ink';

import type { TaskView } from '../engine/engine-contracts.js';
import { listWindowStart, type DashboardLayout } from './screen-layout.js';
import { StyledLineText } from './styled-line.js';
import { EMPTY_LINE, plainLine, type StyledLine } from './styled-text.js';
import { taskRowLine } from './task-list-lines.js';
import { BORDER_COLOR } from './theme.js';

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
  if (views.length === 0) return [plainLine('No tasks. Press n to create one.', 'dim')];
  const selected = Math.max(views.findIndex((view) => view.task.id === selectedId), 0);
  const start = listWindowStart(selected, views.length, layout.listRows);
  return views.slice(start, start + layout.listRows).map((view) =>
    taskRowLine({ view, waiting: waitingFor(view), selected: view.task.id === selectedId, width: layout.listWidth }),
  );
}

/** The task list sized from the dashboard layout; shows as many rows as fit and keeps the selection in view. */
export function TaskList(props: TaskListProps) {
  const { layout, showAll } = props;
  const lines = rows(props);
  const padded = [...lines, ...Array.from({ length: Math.max(layout.listRows - lines.length, 0) }, () => EMPTY_LINE)];
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={BORDER_COLOR}
      paddingX={1}
      width={layout.list.width}
      height={layout.list.height}
      overflow="hidden"
      flexShrink={0}
    >
      <StyledLineText line={plainLine(`Tasks${showAll ? ' (all)' : ''}`, 'dim')} />
      {padded.slice(0, Math.max(layout.listRows, 0)).map((line, index) => (
        <StyledLineText key={index} line={line} />
      ))}
    </Box>
  );
}
