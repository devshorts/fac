import { describe, expect, it } from 'vitest';

import { lineAt } from '../../testing/line-at.js';
import { taskViewLayout } from '../screen-layout.js';
import { lineText, plainLine } from '../text/styled-text.js';
import { overviewWindows } from './overview-windows.js';
import { INITIAL_VIEW } from './task-view-state.js';

function numbered(count: number) {
  return Array.from({ length: count }, (_, index) => plainLine(`line ${index + 1}`));
}

const layout = taskViewLayout({
  rows: 30,
  columns: 100,
  fileNames: [],
  decisionCount: 2,
  artifactRows: 2,
  notice: false,
}).overview;

const cards = {
  brief: numbered(20),
  artifacts: { lines: numbered(12), selectableRows: [0, 11] },
  decisions: numbered(2),
  liveChat: numbered(40),
};

describe('overviewWindows', () => {
  it('ends the Brief window with a count of the lines below it', () => {
    const { brief } = overviewWindows(cards, { layout, state: INITIAL_VIEW });

    expect(brief.lines).toHaveLength(layout.briefBody);
    expect(lineText(lineAt(brief.lines, -1))).toBe(`${20 - (layout.briefBody - 1)} more lines`);
    expect(brief.scroll).toBe(0);
  });

  it('pins Live chat and Decisions to their newest lines by default', () => {
    const windows = overviewWindows(cards, { layout, state: INITIAL_VIEW });

    expect(windows.liveChat.scroll).toBe(40 - layout.liveChatBody);
    expect(windows.decisions.scroll).toBe(0);
  });

  it('keeps the selected Artifacts link in view', () => {
    const windows = overviewWindows(cards, { layout, state: { ...INITIAL_VIEW, link: 1 } });

    expect(windows.artifacts.scroll).toBeGreaterThan(0);
    expect(11 - windows.artifacts.scroll).toBeLessThan(layout.artifactsBody);
  });

  it('scrolls Artifacts by its own offset, clamped, while it has no links', () => {
    const artifacts = { lines: numbered(12), selectableRows: [] };

    const scrollAt = (offset: number) =>
      overviewWindows(
        { ...cards, artifacts },
        { layout, state: { ...INITIAL_VIEW, cardScroll: { ...INITIAL_VIEW.cardScroll, artifacts: offset } } }
      ).artifacts.scroll;

    expect(scrollAt(2)).toBe(2);
    expect(scrollAt(50)).toBe(12 - layout.artifactsBody);
  });

  it('reports the line count and visible rows of every card', () => {
    const { cardSizes } = overviewWindows(cards, { layout, state: INITIAL_VIEW });

    expect(cardSizes).toEqual({
      brief: { lineCount: 20, viewport: layout.briefBody },
      artifacts: { lineCount: 12, viewport: layout.artifactsBody },
      decisions: { lineCount: 2, viewport: layout.decisionsBody },
      liveChat: { lineCount: 40, viewport: layout.liveChatBody },
    });
  });
});
