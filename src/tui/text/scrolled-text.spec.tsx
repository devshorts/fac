import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';

import { AnsiFrame } from '../../testing/ansi-frame.js';
import { PALETTE } from '../../views/palette.js';
import { scrollWindow } from './scroll-window.js';
import { ScrolledText } from './scrolled-text.js';
import { plainLine } from './styled-text.js';
import { ThemeContext, themeFor } from './theme.js';

const ROWS = 4;

function frameOf(lineCount: number, scroll: number): AnsiFrame {
  const lines = Array.from({ length: lineCount }, (_, index) => plainLine(`line ${index + 1}`));
  const window = scrollWindow({ lineCount, rows: ROWS, scroll });

  const { lastFrame, unmount } = render(
    <ThemeContext.Provider value={themeFor('truecolor')}>
      <ScrolledText lines={lines} window={window} />
    </ThemeContext.Provider>
  );

  const frame = AnsiFrame.parse(lastFrame() ?? '');
  unmount();

  return frame;
}

describe('ScrolledText', () => {
  it.each([
    { name: 'no sign when everything fits', lineCount: 4, scroll: 0, lastRow: 'line 4' },
    { name: 'the lines below at the top', lineCount: 10, scroll: 0, lastRow: 'v 7 more below' },
    { name: 'both counts in the middle', lineCount: 10, scroll: 2, lastRow: '^ 2 more above  v 5 more below' },
    { name: 'the lines above at the end', lineCount: 10, scroll: 7, lastRow: '^ 7 more above' },
  ])('shows $name', ({ lineCount, scroll, lastRow }) => {
    const { rows } = frameOf(lineCount, scroll);

    expect(rows).toHaveLength(ROWS);
    expect(rows[0]).toBe(`line ${scroll + 1}`);
    expect(rows.at(-1)).toBe(lastRow);
  });

  it('draws the signs dim', () => {
    expect(frameOf(10, 2).styleOf('v 5 more below')?.fg).toBe(PALETTE.dim);
  });
});
