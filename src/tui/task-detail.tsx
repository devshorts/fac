import { Box, Text } from 'ink';

import type { TaskView } from '../engine/engine-contracts.js';
import { gateLabel, sessionLabel, sizeDetailLabel, statusLabel } from '../views/task-labels.js';

export interface TaskDetailProps {
  readonly view: TaskView;
  /** What the task waits on the user for; shown first when set. */
  readonly waiting: string | undefined;
  readonly resumeCommand: string | undefined;
  readonly files: readonly string[];
  /** The file the next f press opens. */
  readonly nextFile: string | undefined;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <Text wrap="truncate-end">
      <Text dimColor>{label.padEnd(10)}</Text>
      <Text>{value}</Text>
    </Text>
  );
}

function filesLine(files: readonly string[], nextFile: string | undefined): string {
  if (files.length === 0) {
    return '-';
  }
  return files.map((file) => (file === nextFile ? `[${file}]` : file)).join('  ');
}

export function TaskDetail({ view, waiting, resumeCommand, files, nextFile }: TaskDetailProps) {
  const { task } = view;
  return (
    <Box flexDirection="column" borderStyle="round" paddingX={1}>
      {waiting === undefined ? null : <Text bold color="yellow">{`Waiting on you: ${waiting}`}</Text>}
      <Text bold wrap="truncate-end">{`${task.id}  ${task.title}`}</Text>
      <Field label="stage" value={task.stage} />
      <Field label="size" value={sizeDetailLabel(view)} />
      <Field label="status" value={`${statusLabel(view)}${view.driverAlive ? ' (driver running)' : ''}`} />
      <Field label="gate" value={gateLabel(view)} />
      {task.note === undefined ? null : <Field label="note" value={task.note} />}
      <Field label="branch" value={task.branch} />
      <Field label="worktree" value={task.worktree} />
      <Field label="session" value={sessionLabel(task) ?? '-'} />
      <Field label="resume" value={resumeCommand ?? '-'} />
      <Field label="files" value={filesLine(files, nextFile)} />
    </Box>
  );
}
