import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';

import type { GraphTextLine } from '../graph/graph-text.js';
import { GraphOverlay, graphLines, graphViewportLines } from './graph-overlay.js';
import { helpLayout } from './screen-layout.js';
import { lineText } from './text/styled-text.js';

function numbered(count: number): GraphTextLine[] {
  return Array.from({ length: count }, (_, index) => ({ text: `row ${index + 1}`, tone: 'normal' }));
}

/** 13 rows: an 11-row box (status and footer rows excluded), so 9 rows inside the border. */
const LAYOUT = helpLayout({ columns: 40, rows: 13 });

function frameOf(props: { lines: GraphTextLine[]; scroll: number }): string {
  const { lastFrame, unmount } = render(<GraphOverlay {...props} layout={LAYOUT} />);
  const frame = lastFrame() ?? '';
  unmount();
  return frame;
}

describe('GraphOverlay', () => {
  it('shows a window of lines and where it sits when the tree overflows', () => {
    const frame = frameOf({ lines: numbered(30), scroll: 5 });

    expect(frame).toContain('row 6');
    expect(frame).toContain('row 13');
    expect(frame).not.toMatch(/row 5\b/);
    expect(frame).not.toContain('row 14');
    expect(frame).toContain('lines 6-13 of 30');
  });

  it('shows every line and no position when the tree fits', () => {
    const frame = frameOf({ lines: numbered(4), scroll: 0 });

    expect(frame).toContain('row 4');
    expect(frame).not.toContain('lines ');
  });
});

describe('graphViewportLines', () => {
  it('gives every row to the tree when it fits and one row to the position line when it does not', () => {
    expect(graphViewportLines(LAYOUT, 4)).toBe(LAYOUT.viewport);
    expect(graphViewportLines(LAYOUT, 30)).toBe(LAYOUT.viewport - 1);
  });
});

describe('graphLines', () => {
  it('maps tones and cuts long lines to the width', () => {
    const lines = graphLines(
      [
        { text: 'x'.repeat(50), tone: 'normal' },
        { text: 'gate auto', tone: 'dim' },
        { text: 'plan', tone: 'highlight' },
      ],
      20,
    );

    expect(lineText(lines[0]!).length).toBeLessThanOrEqual(20);
    expect(lines[1]?.spans[0]?.tone).toBe('dim');
    expect(lines[2]?.spans[0]).toMatchObject({ tone: 'bright', bold: true });
  });
});
