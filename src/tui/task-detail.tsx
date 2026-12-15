import { Box } from 'ink';

import type { TaskView } from '../engine/engine-contracts.js';
import type { DashboardLayout } from './screen-layout.js';
import { StyledLineText } from './styled-line.js';
import { taskDetailLines } from './task-list-lines.js';
import { BORDER_COLOR } from './theme.js';

export interface TaskDetailProps {
  readonly view: TaskView | undefined;
  /** What the task waits on the user for; shown first when set. */
  readonly waiting: string | undefined;
  readonly resumeCommand: string | undefined;
  readonly files: readonly string[];
  /** The file the next f press opens. */
  readonly nextFile: string | undefined;
  readonly layout: DashboardLayout;
}

export function TaskDetail({ view, waiting, resumeCommand, files, nextFile, layout }: TaskDetailProps) {
  const lines =
    view === undefined ? [] : taskDetailLines({ view, waiting, resumeCommand, files, nextFile, width: layout.detailWidth });
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={BORDER_COLOR}
      paddingX={1}
      width={layout.detail.width}
      height={layout.detail.height}
      overflow="hidden"
      flexShrink={0}
    >
      {lines.slice(0, Math.max(layout.detailRows, 0)).map((line, index) => (
        <StyledLineText key={index} line={line} />
      ))}
    </Box>
  );
}
