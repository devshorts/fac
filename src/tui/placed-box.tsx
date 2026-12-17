import type { ReactNode } from 'react';

import { Box } from 'ink';

import type { Box as ScreenBox } from './screen-layout.js';

export interface PlacedBoxProps {
  /** In terminal cells, as `within`. */
  readonly box: ScreenBox;
  /** The box of the Ink element that holds this one. */
  readonly within: ScreenBox;
  readonly children: ReactNode;
}

/** Draws its children at `box`, whatever else the element around it holds, and cuts them at its edges. */
export function PlacedBox({ box, within, children }: PlacedBoxProps) {
  return (
    <Box
      position="absolute"
      left={box.x - within.x}
      top={box.y - within.y}
      width={box.width}
      height={box.height}
      overflow="hidden"
      flexShrink={0}
    >
      {children}
    </Box>
  );
}
