import type { ScrollWindow } from './scroll-window.js';

import { StyledLineText } from './styled-line.js';
import { plainLine, type StyledLine } from './styled-text.js';
import { TextViewport } from './text-viewport.js';

export interface ScrolledTextProps {
  readonly lines: readonly StyledLine[];
  readonly window: ScrollWindow;
  /** Rows of the text, the sign row included. */
  readonly rows: number;
}

function signLine({ above, below }: ScrollWindow): StyledLine {
  const signs = [...(above > 0 ? [`^ ${above} more above`] : []), ...(below > 0 ? [`v ${below} more below`] : [])];

  return plainLine(signs.join('  '), 'dim');
}

/** The window's lines, then `^ 3 more above` and `v 12 more below` on one row, each only when its count is above 0. */
export function ScrolledText({ lines, window, rows }: ScrolledTextProps) {
  return (
    <>
      <TextViewport lines={lines} scroll={window.scroll} height={window.viewport} emptyText="" position={false} />
      {window.viewport < rows ? <StyledLineText line={signLine(window)} /> : null}
    </>
  );
}
