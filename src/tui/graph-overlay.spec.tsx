import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';

import type { GraphTextLine } from '../graph/graph-text.js';
import { GraphOverlay, graphViewportLines } from './graph-overlay.js';

function numbered(count: number): GraphTextLine[] {
  return Array.from({ length: count }, (_, index) => ({ text: `row ${index + 1}`, tone: 'normal' }));
}

function frameOf(props: { lines: GraphTextLine[]; scroll: number; height: number }): string {
  const { lastFrame, unmount } = render(<GraphOverlay {...props} />);
  const frame = lastFrame() ?? '';
  unmount();
  return frame;
}

describe('GraphOverlay', () => {
  it('shows a window of lines and where it sits when the tree overflows', () => {
    const frame = frameOf({ lines: numbered(30), scroll: 5, height: 10 });

    expect(frame).toContain('row 6');
    expect(frame).toContain('row 15');
    expect(frame).not.toContain('row 5\n');
    expect(frame).not.toContain('row 16');
    expect(frame).toContain('lines 6-15 of 30');
    expect(frame).toContain('up/down scroll, esc close');
  });

  it('shows every line and no position when the tree fits', () => {
    const frame = frameOf({ lines: numbered(4), scroll: 0, height: 10 });

    expect(frame).toContain('row 4');
    expect(frame).not.toContain('lines ');
  });
});

describe('graphViewportLines', () => {
  it('leaves room for the task list and chrome, with a floor', () => {
    expect(graphViewportLines({ rows: 40, listRows: 5 })).toBe(40 - 5 - 6);
    expect(graphViewportLines({ rows: 10, listRows: 8 })).toBe(5);
  });
});
