import type { ReactNode } from 'react';

import { Box } from 'ink';

import type { FilesLayout } from '../../screen-layout.js';
import type { FocusLevel } from '../task-view-state.js';
import type { FilesFrame } from './files-panes.js';

import { Card } from '../../card.js';
import { TextViewport } from '../../text/text-viewport.js';

export interface FilesTabProps {
  readonly files: FilesFrame;
  /** 'panel' -> list border cyan; 'reader' -> diff border cyan. */
  readonly focus: FocusLevel;
  readonly layout: FilesLayout;
  /** First visible diff row. */
  readonly scroll: number;
  /** <FileChatInput>, rendered under the diff while it is open. */
  readonly chatInput: ReactNode;
}

/** The changed-file list, the selected file's diff with its status, and the message input while it is open. */
export function FilesTab({ files, focus, layout, scroll, chatInput }: FilesTabProps) {
  const { list, diff, input } = layout;
  const { heading, lines } = files.diff;

  return (
    <Box flexDirection={layout.arrangement === 'side-by-side' ? 'row' : 'column'} flexShrink={0}>
      <Card focused={focus === 'panel'} width={list.width} height={list.height}>
        <TextViewport lines={files.list} scroll={0} height={layout.listRows + 1} emptyText="" position={false} />
      </Card>
      <Box flexDirection="column" flexShrink={0}>
        <Card
          {...(heading === undefined ? {} : heading)}
          focused={focus === 'reader'}
          width={diff.width}
          height={diff.height}
        >
          <TextViewport lines={lines} scroll={scroll} height={layout.diffViewport} emptyText="" position={false} />
          <TextViewport lines={files.status} scroll={0} height={files.status.length} emptyText="" position={false} />
        </Card>
        {input === undefined ? null : chatInput}
      </Box>
    </Box>
  );
}
