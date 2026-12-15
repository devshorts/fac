import { Box, Text } from 'ink';

import type { TaskView } from '../engine/engine-contracts.js';
import { sizeLabel, statusLabel } from '../views/task-labels.js';

export interface TaskListProps {
  readonly views: readonly TaskView[];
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

function TaskRow({ view, selected, waiting }: { view: TaskView; selected: boolean; waiting: string | undefined }) {
  return (
    <Text inverse={selected}>
      <Text>{view.needsYou ? '! ' : '  '}</Text>
      <Text bold>{view.task.id.padEnd(7)}</Text>
      <Text dimColor={view.task.size === undefined}>{sizeLabel(view).padEnd(SIZE_WIDTH)}</Text>
      <Text color={statusColor(view)}>{statusLabel(view).padEnd(22)}</Text>
      <Text>{view.task.stage.padEnd(14)}</Text>
      <Text bold color="yellow">
        {`${waiting ?? ''}  `.padEnd(WAITING_WIDTH)}
      </Text>
      <Text>{view.task.title}</Text>
    </Text>
  );
}

export function TaskList({ views, selectedId, showAll, waitingFor }: TaskListProps) {
  return (
    <Box flexDirection="column" borderStyle="round" paddingX={1}>
      <Text dimColor>{`Tasks${showAll ? ' (all)' : ''}`}</Text>
      {views.length === 0 ? (
        <Text dimColor>No tasks. Press n to create one.</Text>
      ) : (
        views.map((view) => (
          <TaskRow key={view.task.id} view={view} selected={view.task.id === selectedId} waiting={waitingFor(view)} />
        ))
      )}
    </Box>
  );
}
