import { Box } from 'ink';
import type { ReactNode } from 'react';

import { StyledLineText } from './text/styled-line.js';
import { span } from './text/styled-text.js';
import { clipSpans } from './text/word-wrap.js';

export interface StatusRowProps {
  readonly width: number;
  /** The confirm prompt, the r/t LineInput, or the status text. */
  readonly children: ReactNode;
}

/** The one-row status line under every screen; exactly one row whether empty, short or long. */
export function StatusRow({ width, children }: StatusRowProps) {
  return (
    <Box height={1} width={width} overflow="hidden" flexShrink={0}>
      {children}
    </Box>
  );
}

export interface StatusTextProps {
  readonly text: string;
  readonly error: boolean;
  readonly bold?: boolean;
  readonly width: number;
}

/** Status text cut to the width with no marker; red when it reports an error. */
export function StatusText({ text, error, bold, width }: StatusTextProps) {
  const tone = error ? 'red' : 'text';
  return <StyledLineText line={{ spans: clipSpans([span(text, tone, { bold: bold ?? false })], width) }} />;
}
