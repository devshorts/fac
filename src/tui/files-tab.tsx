import { Box } from 'ink';

import { StyledLineText } from './styled-line.js';
import { EMPTY_LINE, plainLine, span, type StyledLine } from './styled-text.js';
import { listWindowStart, type FilesLayout } from './screen-layout.js';
import { TextViewport } from './text-viewport.js';
import type { FocusLevel } from './task-view-state.js';
import { BORDER_COLOR, FOCUS_BORDER_COLOR } from './theme.js';
import { clipSpans } from './word-wrap.js';

export interface FilesTabProps {
  readonly fileNames: readonly string[];
  readonly selected: number;
  /** 'panel' -> list border cyan; 'reader' -> reader border cyan. */
  readonly focus: FocusLevel;
  readonly layout: FilesLayout;
  /** Panel height in rows. */
  readonly height: number;
  /** The selected file rendered. */
  readonly lines: readonly StyledLine[];
  readonly scroll: number;
}

function fileRow(request: { name: string; selected: boolean; focus: FocusLevel; width: number }): StyledLine {
  const { name, selected, focus, width } = request;
  if (!selected) return { spans: clipSpans([span(`  ${name}`, 'dim')], width) };
  const text = `> ${name}`.padEnd(width);
  const styled = focus === 'panel' ? span(text, 'ink', { background: 'cyan', bold: true }) : span(text, 'cyan', { bold: true });
  return { spans: clipSpans([styled], width) };
}

function listLines(props: FilesTabProps, width: number): StyledLine[] {
  const { fileNames, selected, focus, layout } = props;
  if (fileNames.length === 0) return [plainLine('No files yet.', 'dim')];
  const start = listWindowStart(selected, fileNames.length, layout.listRows);
  return fileNames
    .slice(start, start + layout.listRows)
    .map((name, index) => fileRow({ name, selected: start + index === selected, focus, width }));
}

function heading(text: string, width: number): StyledLine {
  return { spans: clipSpans([span(text, 'cyan', { bold: true })], width) };
}

/** The task file list beside a reader pane showing the selected file as markdown. */
export function FilesTab(props: FilesTabProps) {
  const { fileNames, selected, focus, layout, height, lines, scroll } = props;
  const listWidth = layout.listOuter - 4;
  const rows = listLines(props, listWidth);
  const padded = [...rows, ...Array.from({ length: Math.max(layout.listRows - rows.length, 0) }, () => EMPTY_LINE)];
  const name = fileNames[selected];
  return (
    <Box height={height} flexShrink={0}>
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor={focus === 'panel' ? FOCUS_BORDER_COLOR : BORDER_COLOR}
        paddingX={1}
        width={layout.listOuter}
        height={height}
        overflow="hidden"
        flexShrink={0}
      >
        <StyledLineText line={heading('Files', listWidth)} />
        {padded.slice(0, layout.listRows).map((line, index) => (
          <StyledLineText key={index} line={line} />
        ))}
      </Box>
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor={focus === 'reader' ? FOCUS_BORDER_COLOR : BORDER_COLOR}
        paddingX={1}
        flexGrow={1}
        height={height}
        overflow="hidden"
      >
        <StyledLineText line={heading(name ?? '', layout.readerWidth)} />
        <TextViewport
          lines={name === undefined ? [] : lines}
          scroll={scroll}
          height={layout.readerViewport}
          emptyText={name === undefined ? '' : 'Empty file.'}
          position
        />
      </Box>
    </Box>
  );
}
