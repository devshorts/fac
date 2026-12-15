import { Box, Text } from 'ink';

import type { TaskView } from '../engine/engine-contracts.js';
import { statusLabel } from '../views/task-labels.js';

export interface TaskListProps {
  readonly views: readonly TaskView[];
  readonly selectedId: string | undefined;
  readonly showAll: boolean;
}

function statusColor(view: TaskView): string | undefined {
  if (view.needsYou) {
    return 'yellow';
  }
  if (view.task.status === 'running') {
    return 'green';
  }
  return view.task.status === 'done' ? 'gray' : undefined;
}

function TaskRow({ view, selected }: { view: TaskView; selected: boolean }) {
  return (
    <Text inverse={selected}>
      <Text>{view.needsYou ? '! ' : '  '}</Text>
      <Text bold>{view.task.id.padEnd(7)}</Text>
      <Text color={statusColor(view)}>{statusLabel(view).padEnd(22)}</Text>
      <Text>{view.task.stage.padEnd(14)}</Text>
      <Text>{view.task.title}</Text>
    </Text>
  );
}

export function TaskList({ views, selectedId, showAll }: TaskListProps) {
  return (
    <Box flexDirection="column" borderStyle="round" paddingX={1}>
      <Text dimColor>{`Tasks${showAll ? ' (all)' : ''}`}</Text>
      {views.length === 0 ? (
        <Text dimColor>No tasks. Press n to create one.</Text>
      ) : (
        views.map((view) => <TaskRow key={view.task.id} view={view} selected={view.task.id === selectedId} />)
      )}
    </Box>
  );
}
