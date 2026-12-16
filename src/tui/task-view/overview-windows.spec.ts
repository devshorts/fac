import { describe, expect, it } from 'vitest';

import { lineAt } from '../../testing/line-at.js';
import { taskViewLayout } from '../screen-layout.js';
import { lineText, plainLine } from '../text/styled-text.js';
import { overviewWindows } from './overview-windows.js';
import { FOLLOW, INITIAL_VIEW } from './task-view-state.js';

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

  it('reports each scrollable card size for the wheel', () => {
    const { mouseCards } = overviewWindows(cards, {
      layout,
      state: { ...INITIAL_VIEW, cardScroll: { brief: 0, decisions: 0, liveChat: FOLLOW } },
    });

    expect(mouseCards.liveChat).toEqual({ lineCount: 40, viewport: layout.liveChatBody });
  });
});
