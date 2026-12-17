import { describe, expect, it } from 'vitest';

import type { OptionBlock } from './gate-panel-lines.js';

import { scrollWindow } from '../text/scroll-window.js';
import { isLabelInView, revealOption, stepGatePanel } from './gate-panel-scroll.js';

/** Rows of the pane: five lines of text and the sign row. */
const ROWS = 6;

/** The panel's ten lines, with ten more lines of the pane below them. */
const LINE_COUNT = 20;

const FIRST: OptionBlock = { question: 0, option: 0, start: 0, end: 3, labelLine: 2 };
const SECOND: OptionBlock = { question: 0, option: 1, start: 3, end: 5, labelLine: 3 };
const THIRD: OptionBlock = { question: 1, option: 0, start: 5, end: 10, labelLine: 7 };
const BLOCKS = [FIRST, SECOND, THIRD];

/** One option longer than the pane shows, then a short one. */
const TALL: OptionBlock = { question: 0, option: 0, start: 0, end: 9, labelLine: 2 };
const AFTER_TALL: OptionBlock = { question: 0, option: 1, start: 9, end: 10, labelLine: 9 };

function windowAt(scroll: number) {
  return scrollWindow({ lineCount: LINE_COUNT, rows: ROWS, scroll });
}

interface Step {
  readonly name: string;
  readonly blocks: readonly OptionBlock[];
  readonly from: OptionBlock | undefined;
  readonly scroll: number;
  readonly delta: -1 | 1;
  readonly to: OptionBlock | undefined;
  readonly toScroll: number;
}

function highlightOf(block: OptionBlock | undefined) {
  return block === undefined ? undefined : { question: block.question, option: block.option };
}

describe('stepGatePanel', () => {
  it.each<Step>([
    {
      name: 'scrolls down without options',
      blocks: [],
      from: undefined,
      scroll: 0,
      delta: 1,
      to: undefined,
      toScroll: 1,
    },
    {
      name: 'scrolls up without options',
      blocks: [],
      from: undefined,
      scroll: 4,
      delta: -1,
      to: undefined,
      toScroll: 3,
    },
    {
      name: 'stops at the top without options',
      blocks: [],
      from: undefined,
      scroll: 0,
      delta: -1,
      to: undefined,
      toScroll: 0,
    },
    {
      name: 'brings back an option above the window',
      blocks: BLOCKS,
      from: FIRST,
      scroll: 9,
      delta: 1,
      to: FIRST,
      toScroll: 0,
    },
    {
      name: 'brings back an option below the window',
      blocks: BLOCKS,
      from: THIRD,
      scroll: 0,
      delta: -1,
      to: THIRD,
      toScroll: 5,
    },
    {
      name: 'brings back the last option from below the window',
      blocks: BLOCKS,
      from: THIRD,
      scroll: 0,
      delta: 1,
      to: THIRD,
      toScroll: 5,
    },
    {
      name: 'scrolls on from a last option above the window',
      blocks: BLOCKS,
      from: THIRD,
      scroll: 11,
      delta: 1,
      to: THIRD,
      toScroll: 12,
    },
    {
      name: 'brings back a last option above the window',
      blocks: BLOCKS,
      from: THIRD,
      scroll: 12,
      delta: -1,
      to: THIRD,
      toScroll: 5,
    },
    {
      name: 'scrolls down through a tall option',
      blocks: [TALL, AFTER_TALL],
      from: TALL,
      scroll: 1,
      delta: 1,
      to: TALL,
      toScroll: 2,
    },
    {
      name: 'scrolls up through a tall option',
      blocks: [TALL, AFTER_TALL],
      from: TALL,
      scroll: 4,
      delta: -1,
      to: TALL,
      toScroll: 3,
    },
    {
      name: 'leaves a tall option at its end',
      blocks: [TALL, AFTER_TALL],
      from: TALL,
      scroll: 4,
      delta: 1,
      to: AFTER_TALL,
      toScroll: 5,
    },
    { name: 'highlights the next option', blocks: BLOCKS, from: FIRST, scroll: 0, delta: 1, to: SECOND, toScroll: 0 },
    { name: 'moves into the next question', blocks: BLOCKS, from: SECOND, scroll: 0, delta: 1, to: THIRD, toScroll: 5 },
    {
      name: 'moves back into the previous question',
      blocks: BLOCKS,
      from: THIRD,
      scroll: 5,
      delta: -1,
      to: SECOND,
      toScroll: 3,
    },
    { name: 'scrolls past the last option', blocks: BLOCKS, from: THIRD, scroll: 5, delta: 1, to: THIRD, toScroll: 6 },
    {
      name: 'stays on the first option at the top',
      blocks: BLOCKS,
      from: FIRST,
      scroll: 0,
      delta: -1,
      to: FIRST,
      toScroll: 0,
    },
    {
      name: 'stops at the end of the pane',
      blocks: BLOCKS,
      from: THIRD,
      scroll: 15,
      delta: 1,
      to: THIRD,
      toScroll: 15,
    },
  ])('$name', ({ blocks, from, scroll, delta, to, toScroll }) => {
    const step = stepGatePanel({ blocks, highlight: highlightOf(from), window: windowAt(scroll), delta });

    expect(step).toEqual({ highlight: highlightOf(to), scroll: toScroll });
  });
});

describe('revealOption', () => {
  it.each([
    { name: 'stays when the option is in view', block: SECOND, scroll: 2, expected: 2 },
    { name: 'moves down just far enough', block: THIRD, scroll: 3, expected: 5 },
    { name: 'moves up just far enough', block: SECOND, scroll: 8, expected: 3 },
    {
      name: 'shows the label of a tall option from above it',
      block: { ...TALL, labelLine: 7 },
      scroll: 0,
      expected: 3,
    },
    { name: 'shows the label of a tall option from below it', block: TALL, scroll: 12, expected: 2 },
  ])('$name', ({ block, scroll, expected }) => {
    expect(revealOption(block, windowAt(scroll))).toBe(expected);
  });
});

describe('isLabelInView', () => {
  it.each([
    { name: 'on the first row', scroll: 7, expected: true },
    { name: 'on the last row', scroll: 3, expected: true },
    { name: 'just above the window', scroll: 8, expected: false },
    { name: 'just below the window', scroll: 2, expected: false },
  ])('finds a label $name: $expected', ({ scroll, expected }) => {
    expect(isLabelInView(THIRD, windowAt(scroll))).toBe(expected);
  });
});
