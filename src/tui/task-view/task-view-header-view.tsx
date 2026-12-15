import { Box } from 'ink';

import { StyledLineText } from '../text/styled-line.js';
import { headerLines, type TaskViewHeader } from './task-view-header.js';

/** Title, stage strip with the status pill, and the note line: three rows fitted to `width`. */
export function TaskViewHeaderView({ header, width }: { readonly header: TaskViewHeader; readonly width: number }) {
  return (
    <Box flexDirection="column" height={3} flexShrink={0}>
      {headerLines(header, width).map((line, index) => (
        <StyledLineText key={index} line={line} />
      ))}
    </Box>
  );
}
