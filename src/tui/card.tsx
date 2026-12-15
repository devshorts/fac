import { Box } from 'ink';
import type { ReactNode } from 'react';

import { StyledLineText } from './styled-line.js';
import { span } from './styled-text.js';
import { BORDER_COLOR, FOCUS_BORDER_COLOR } from './theme.js';
import { clipSpans } from './word-wrap.js';

export interface CardProps {
  readonly title: string;
  /** Dim, after the title. */
  readonly subtitle?: string;
  /** Border cyan when true, else the border colour. */
  readonly focused: boolean;
  /** Outer columns. */
  readonly width: number;
  /** Outer rows; the body gets height - 3 (borders and heading). */
  readonly height: number;
  readonly children: ReactNode;
}

/** A round-bordered box with a cyan bold heading row. */
export function Card({ title, subtitle, focused, width, height, children }: CardProps) {
  const heading = [span(title, 'cyan', { bold: true }), ...(subtitle === undefined ? [] : [span(`  ${subtitle}`, 'dim')])];
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={focused ? FOCUS_BORDER_COLOR : BORDER_COLOR}
      paddingX={1}
      width={width}
      height={height}
      overflow="hidden"
      flexShrink={0}
    >
      <StyledLineText line={{ spans: clipSpans(heading, width - 4) }} />
      {children}
    </Box>
  );
}
