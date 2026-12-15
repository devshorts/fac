import { Box, Text } from 'ink';

import type { TaskView } from '../engine/engine-contracts.js';
import { sizeLabel, statusLabel } from '../views/task-labels.js';
import type { DashboardGroup, DashboardRow } from '../views/task-order.js';

export interface TaskListProps {
  readonly rows: readonly DashboardRow[];
  readonly selectedId: string | undefined;
  readonly showAll: boolean;
  /** Waiting text per row; undefined leaves the column blank. */
  readonly waitingFor: (view: TaskView) => string | undefined;
}

const WAITING_WIDTH = 18;
/** The longest size, medium, plus two spaces. */
const SIZE_WIDTH = 8;

function statusColor(view: TaskView): string | undefined {
  if (view.needsYou) {
    return 'yellow';
  }
  if (view.task.status === 'running') {
    return 'green';
  }
  return view.task.status === 'done' ? 'gray' : undefined;
}

const GROUP_HEADINGS: Readonly<Record<DashboardGroup, string | undefined>> = {
  active: undefined,
  queued: 'Queue',
  done: 'Done',
};

/** Three columns: the needs-you marker, or the queue position right-aligned in two. */
function gutter(row: DashboardRow): string {
  if (row.queuePosition !== undefined) return `${String(row.queuePosition).padStart(2)} `;
  return row.view.needsYou ? '!  ' : '   ';
}

function TaskRow({ row, selected, waiting }: { row: DashboardRow; selected: boolean; waiting: string | undefined }) {
  const { view } = row;
  return (
    <Text inverse={selected}>
      <Text>{gutter(row)}</Text>
      <Text bold>{view.task.id.padEnd(7)}</Text>
      <Text dimColor={view.task.size === undefined}>{sizeLabel(view).padEnd(SIZE_WIDTH)}</Text>
      <Text color={statusColor(view)}>{(row.queueStatus ?? statusLabel(view)).padEnd(22)}</Text>
      <Text>{view.task.stage.padEnd(14)}</Text>
      <Text bold color="yellow">
        {`${waiting ?? ''}  `.padEnd(WAITING_WIDTH)}
      </Text>
      <Text>{view.task.title}</Text>
      {row.queueMarker === undefined ? null : <Text dimColor>{` (${row.queueMarker})`}</Text>}
    </Text>
  );
}

/** A dim heading opens the queue and done groups; the active group sits under the box title. */
function startsGroup(rows: readonly DashboardRow[], index: number): string | undefined {
  const group = rows[index]?.group;
  if (group === undefined || rows[index - 1]?.group === group) return undefined;
  return GROUP_HEADINGS[group];
}

/** Lines the list body takes: one per row plus one per group heading. */
export function taskListBodyLines(rows: readonly DashboardRow[]): number {
  return rows.length + rows.filter((_row, index) => startsGroup(rows, index) !== undefined).length;
}

export function TaskList({ rows, selectedId, showAll, waitingFor }: TaskListProps) {
  return (
    <Box flexDirection="column" borderStyle="round" paddingX={1}>
      <Text dimColor>{`Tasks${showAll ? ' (all)' : ''}`}</Text>
      {rows.length === 0 ? (
        <Text dimColor>No tasks. Press n to create one.</Text>
      ) : (
        rows.map((row, index) => {
          const heading = startsGroup(rows, index);
          return (
            <Box key={row.view.task.id} flexDirection="column">
              {heading === undefined ? null : <Text dimColor>{heading}</Text>}
              <TaskRow row={row} selected={row.view.task.id === selectedId} waiting={waitingFor(row.view)} />
            </Box>
          );
        })
      )}
    </Box>
  );
}
