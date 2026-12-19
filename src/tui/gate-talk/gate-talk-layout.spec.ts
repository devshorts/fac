import { describe, expect, it } from 'vitest';

import type { ChatBlock } from '../../views/chat-model.js';

import { lineAt } from '../../testing/line-at.js';
import { FOLLOW } from '../task-view/task-view-state.js';
import { scrollWindow } from '../text/scroll-window.js';
import { lineText } from '../text/styled-text.js';
import {
  buildGateTalkPane,
  conversationScroll,
  GATE_TALK_TEXT,
  gateTalkLayout,
  gateTalkTextLines,
} from './gate-talk-layout.js';

const LONG = 100;

function messages(count: number): ChatBlock[] {
  return Array.from({ length: count }, (_, index) => ({
    kind: 'message',
    speaker: 'agent',
    name: 'weigher',
    at: '2026-01-01T10:00:00.000Z',
    text: `point ${index + 1}`,
  }));
}

describe('gateTalkLayout', () => {
  it.each([
    { detailRows: 8, width: 100, draftRows: 1, expected: [2, 1, 2, 3] },
    { detailRows: 8, width: 100, draftRows: 3, expected: [2, 1, 1, 4] },
    { detailRows: 8, width: 60, draftRows: 1, expected: [2, 2, 1, 3] },
    { detailRows: 8, width: 60, draftRows: 3, expected: [2, 2, 1, 3] },
    { detailRows: 8, width: 30, draftRows: 1, expected: [2, 3, 0, 3] },
    { detailRows: 11, width: 76, draftRows: 1, expected: [4, 1, 3, 3] },
    { detailRows: 20, width: 76, draftRows: 1, expected: [8, 1, 8, 3] },
    { detailRows: 32, width: 96, draftRows: 1, expected: [14, 1, 14, 3] },
  ])(
    'splits $detailRows rows of $width columns with a $draftRows-row draft',
    ({ detailRows, width, draftRows, expected }) => {
      const layout = gateTalkLayout({ detailRows, width, lineCount: LONG, draftRows });

      expect([layout.questionRows, layout.textRows, layout.conversationRows, layout.inputRows]).toEqual(expected);
    }
  );

  const sizes = [8, 11, 32].flatMap(detailRows => [30, 40, 60, 72, 73, 100].map(width => ({ detailRows, width })));

  it.each(sizes)('uses every one of $detailRows rows at $width columns', ({ detailRows, width }) => {
    for (const lineCount of [0, 1, LONG]) {
      for (const draftRows of [1, 3, LONG]) {
        const layout = gateTalkLayout({ detailRows, width, lineCount, draftRows });
        const { questionRows, textRows, conversationRows, inputRows } = layout;

        expect(questionRows + textRows + conversationRows + inputRows).toBe(detailRows);
        expect(questionRows).toBeGreaterThanOrEqual(2);
        expect(conversationRows).toBeLessThanOrEqual(lineCount);
        expect(inputRows).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('gives a short conversation only the rows it needs', () => {
    expect(gateTalkLayout({ detailRows: 32, width: 100, lineCount: 4, draftRows: 1 })).toMatchObject({
      conversationRows: 4,
      questionRows: 24,
    });
  });

  it.each([
    { width: 73, rows: 1 },
    { width: 72, rows: 2 },
    { width: 40, rows: 2 },
    { width: 30, rows: 3 },
  ])('keeps $rows rows for the whole text at $width columns', ({ width, rows }) => {
    const { textRows } = gateTalkLayout({ detailRows: 20, width, lineCount: 0, draftRows: 1 });
    const lines = gateTalkTextLines(width).map(lineText);

    expect(textRows).toBe(rows);
    expect(lines.length).toBeLessThanOrEqual(textRows);
    expect(lines.join(' ')).toBe(GATE_TALK_TEXT);
  });
});

describe('buildGateTalkPane', () => {
  const request = { blocks: messages(30), draft: { text: '' }, detailRows: 20, width: 100 };

  it('shows the end of the conversation while it follows', () => {
    const { lines, window } = buildGateTalkPane({ ...request, scroll: FOLLOW });

    expect(window).toMatchObject({ lineCount: 31, rows: 8, scroll: 24, below: 0 });
    expect(lineText(lineAt(lines, 0))).toBe('2026-01-01');
    expect(lineText(lineAt(lines, 30))).toContain('point 30');
  });

  it('wraps the draft to the text of its box', () => {
    const { layout } = buildGateTalkPane({ ...request, draft: { text: 'word '.repeat(30) }, scroll: FOLLOW });

    expect(layout.inputRows).toBe(4);
  });
});

describe('conversationScroll', () => {
  it('moves from the line on screen', () => {
    const window = scrollWindow({ lineCount: 30, rows: 8, scroll: FOLLOW });

    expect(conversationScroll(window, -1)).toBe(22);
    expect(conversationScroll(window, -100)).toBe(0);
  });

  it('follows again once nothing is left below', () => {
    const above = scrollWindow({ lineCount: 30, rows: 8, scroll: 20 });

    expect(conversationScroll(above, 1)).toBe(21);
    expect(conversationScroll(above, 3)).toBe(FOLLOW);
  });
});
