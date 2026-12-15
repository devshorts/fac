import { Box } from 'ink';

import { Card } from '../card.js';
import { type ContextLayout, innerWidth, listWindowStart, type TaskViewPaneBoxes } from '../screen-layout.js';
import { span, type StyledLine } from '../text/styled-text.js';
import { TextViewport } from '../text/text-viewport.js';
import { clipSpans } from '../text/word-wrap.js';
import { type FocusLevel, NO_TASK_FILES } from './task-view-state.js';

export interface ContextTabProps {
  readonly fileNames: readonly string[];
  readonly selected: number;
  /** 'panel' -> list border cyan; 'reader' -> reader border cyan. */
  readonly focus: FocusLevel;
  readonly layout: ContextLayout;
  readonly boxes: Pick<TaskViewPaneBoxes, 'contextList' | 'contextReader'>;
  /** The selected file rendered. */
  readonly lines: readonly StyledLine[];
  readonly scroll: number;
}

function fileRow(request: { name: string; selected: boolean; focus: FocusLevel; width: number }): StyledLine {
  const { name, selected, focus, width } = request;
  if (!selected) {
    return { spans: clipSpans([span(`  ${name}`, 'dim')], width) };
  }
  const text = `> ${name}`.padEnd(width);

  const styled =
    focus === 'panel' ? span(text, 'ink', { background: 'cyan', bold: true }) : span(text, 'cyan', { bold: true });

  return { spans: clipSpans([styled], width) };
}

function listLines(props: ContextTabProps): StyledLine[] {
  const { fileNames, selected, focus, layout, boxes } = props;
  const width = innerWidth(boxes.contextList.width);
  const start = listWindowStart(selected, fileNames.length, layout.listRows);

  return fileNames
    .slice(start, start + layout.listRows)
    .map((name, index) => fileRow({ name, selected: start + index === selected, focus, width }));
}

/** The task file list beside a reader pane showing the selected file as markdown. */
export function ContextTab(props: ContextTabProps) {
  const { fileNames, selected, focus, layout, boxes, lines, scroll } = props;
  const { contextList, contextReader } = boxes;
  const name = fileNames[selected];

  return (
    <Box height={contextList.height} flexShrink={0}>
      <Card title="Context" focused={focus === 'panel'} width={contextList.width} height={contextList.height}>
        <TextViewport
          lines={listLines(props)}
          scroll={0}
          height={layout.listRows}
          emptyText={NO_TASK_FILES}
          position={false}
        />
      </Card>
      <Card title={name ?? ''} focused={focus === 'reader'} width={contextReader.width} height={contextReader.height}>
        <TextViewport
          lines={name === undefined ? [] : lines}
          scroll={scroll}
          height={layout.readerViewport}
          emptyText={name === undefined ? '' : 'Empty file.'}
          position
        />
      </Card>
    </Box>
  );
}
