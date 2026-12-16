import type { ReactNode } from 'react';

import { Box } from 'ink';

import { StyledLineText } from './text/styled-line.js';
import { span, type Span, spansWidth } from './text/styled-text.js';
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
  /** URL of the live `fac web` server, right-aligned while the status text leaves room for it. */
  readonly webUrl?: string;
}

const WEB_GAP = 2;

/** Status text cut to the width with no marker, red when it reports an error; then `Web: <url>` at the right edge. */
export function statusSpans({ text, error, bold, width, webUrl }: StatusTextProps): Span[] {
  const status = text.length === 0 ? [] : [span(text, error ? 'red' : 'text', { bold: bold ?? false })];
  if (webUrl === undefined) {
    return clipSpans(status, width);
  }
  const web = [span('Web: ', 'dim'), span(webUrl, 'code')];
  const gap = width - spansWidth(status) - spansWidth(web);
  if (status.length === 0) {
    return clipSpans([span(' '.repeat(Math.max(gap, 0)), 'text'), ...web], width);
  }
  if (gap < WEB_GAP) {
    return clipSpans(status, width);
  }

  return [...status, span(' '.repeat(gap), 'text'), ...web];
}

export function StatusText(props: StatusTextProps) {
  return <StyledLineText line={{ spans: statusSpans(props) }} />;
}
