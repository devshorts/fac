import type { ReactNode } from 'react';

import { Box } from 'ink';

import { innerWidth } from './screen-layout.js';
import { StyledLineText } from './text/styled-line.js';
import { span, type Span } from './text/styled-text.js';
import { useTheme } from './text/theme.js';
import { clipSpans } from './text/word-wrap.js';

/** 'accent': cyan bold (task view panes); 'muted': dim (dashboard list). */
export type CardHeadingTone = 'accent' | 'muted';

export interface CardProps {
  /** The heading row; no heading row when undefined. */
  readonly title?: string;
  readonly headingTone?: CardHeadingTone;
  /** Dim, after the title. */
  readonly subtitle?: string;
  /** Border cyan when true, else the border colour. */
  readonly focused: boolean;
  /** Outer columns. */
  readonly width: number;
  /** Outer rows; the body gets height - 3 with a heading, height - 2 without. */
  readonly height: number;
  /** This border side is drawn in the theme's dividerActive colors: the side on a grabbed divider. */
  readonly highlightEdge?: 'bottom' | 'top';
  readonly children: ReactNode;
}

function headingSpans(title: string, tone: CardHeadingTone, subtitle: string | undefined): Span[] {
  const titleSpan = tone === 'accent' ? span(title, 'cyan', { bold: true }) : span(title, 'dim');

  return [titleSpan, ...(subtitle === undefined ? [] : [span(`  ${subtitle}`, 'dim')])];
}

/** A round-bordered, padded box, with an optional heading row; every bordered pane of the TUI is one. */
export function Card({
  title,
  headingTone = 'accent',
  subtitle,
  focused,
  width,
  height,
  highlightEdge,
  children,
}: CardProps) {
  const theme = useTheme();
  const border = focused ? theme.focusBorder : theme.border;
  const top = highlightEdge === 'top' ? theme.dividerActive : border;
  const bottom = highlightEdge === 'bottom' ? theme.dividerActive : border;

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderTopColor={top.color}
      borderTopDimColor={top.dimColor}
      borderBottomColor={bottom.color}
      borderBottomDimColor={bottom.dimColor}
      borderLeftColor={border.color}
      borderLeftDimColor={border.dimColor}
      borderRightColor={border.color}
      borderRightDimColor={border.dimColor}
      paddingX={1}
      width={width}
      height={height}
      overflow="hidden"
      flexShrink={0}
    >
      {title === undefined ? null : (
        <StyledLineText line={{ spans: clipSpans(headingSpans(title, headingTone, subtitle), innerWidth(width)) }} />
      )}
      {children}
    </Box>
  );
}
