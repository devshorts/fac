import { Box } from 'ink';

import { useKeyBindings } from '../key-bindings-context.js';
import { StyledLineText } from '../text/styled-line.js';
import { headerLines, headerRows, type TaskViewHeader } from './task-view-header.js';

/** Title, stage strip with the status pill, and the note line when there is one, each fitted to `width`. */
export function TaskViewHeaderView({ header, width }: { readonly header: TaskViewHeader; readonly width: number }) {
  const keys = useKeyBindings();

  return (
    <Box flexDirection="column" height={headerRows(header)} flexShrink={0}>
      {headerLines(header, width, keys).map((line, index) => (
        <StyledLineText key={index} line={line} />
      ))}
    </Box>
  );
}
