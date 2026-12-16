import { describe, expect, it } from 'vitest';

import { type DetailPaneExtent, type DetailScroll, detailWindow, scrollDetailBy } from './detail-scroll.js';

/** 20 lines in 5 rows: 4 rows of text and the signs, so the last scroll is 16. */
const PANE: DetailPaneExtent = { taskId: 'T-001', gateKey: 'gate', lineCount: 20, rows: 5, promptIndex: 10 };

function at(position: DetailScroll['position'], key: Partial<DetailScroll> = {}): DetailScroll {
  return { taskId: 'T-001', gateKey: 'gate', position, ...key };
}

describe('detailWindow', () => {
  it.each([
    { name: 'at the top with nothing stored', stored: undefined, pane: PANE, expected: 0 },
    { name: 'at the stored line', stored: at(7), pane: PANE, expected: 7 },
    { name: 'at the end when the stored line is past it', stored: at(99), pane: PANE, expected: 16 },
    { name: "at the top after another task's scroll", stored: at(7, { taskId: 'T-002' }), pane: PANE, expected: 0 },
    { name: 'at the top after the gate changed', stored: at(7, { gateKey: 'old' }), pane: PANE, expected: 0 },
    {
      name: 'at the top after the task left the gate',
      stored: at(7),
      pane: { ...PANE, gateKey: undefined },
      expected: 0,
    },
    { name: 'with the prompt on the last text row', stored: at('prompt'), pane: PANE, expected: 7 },
    {
      name: 'at the top when the prompt shows there',
      stored: at('prompt'),
      pane: { ...PANE, promptIndex: 3 },
      expected: 0,
    },
    {
      name: 'at the top when everything fits',
      stored: at('prompt'),
      pane: { ...PANE, lineCount: 5, promptIndex: 4 },
      expected: 0,
    },
    {
      name: 'at the top without a prompt',
      stored: at('prompt'),
      pane: { ...PANE, promptIndex: undefined },
      expected: 0,
    },
  ])('places the pane $name', ({ stored, pane, expected }) => {
    expect(detailWindow(stored, pane).scroll).toBe(expected);
  });
});

describe('scrollDetailBy', () => {
  it.each([
    { name: 'down from the top', stored: undefined, delta: 3, expected: 3 },
    { name: 'up from a line', stored: at(7), delta: -3, expected: 4 },
    { name: 'up from the prompt', stored: at('prompt'), delta: -3, expected: 4 },
    { name: 'to the top and no further', stored: at(2), delta: -3, expected: 0 },
    { name: 'to the end and no further', stored: at(15), delta: 3, expected: 16 },
    { name: 'from the top after the gate changed', stored: at(9, { gateKey: 'old' }), delta: 3, expected: 3 },
  ])('moves with the wheel $name', ({ stored, delta, expected }) => {
    expect(scrollDetailBy(stored, PANE, delta)).toEqual(at(expected));
  });
});
