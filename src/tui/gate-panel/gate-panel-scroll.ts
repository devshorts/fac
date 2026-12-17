import type { OptionBlock } from './gate-panel-lines.js';
import type { HighlightedOption } from './gate-panel-state.js';

import { clamp } from '../clamp.js';
import { scrolledBy, type ScrollWindow } from '../text/scroll-window.js';

export interface GatePanelStep {
  readonly highlight: HighlightedOption | undefined;
  readonly scroll: number;
}

export interface GatePanelMove {
  readonly blocks: readonly OptionBlock[];
  readonly highlight: HighlightedOption | undefined;
  readonly window: ScrollWindow;
  readonly delta: -1 | 1;
}

function isHighlighted(block: OptionBlock, highlight: HighlightedOption | undefined): boolean {
  return block.question === highlight?.question && block.option === highlight.option;
}

export function highlightedBlock(
  blocks: readonly OptionBlock[],
  highlight: HighlightedOption | undefined
): OptionBlock | undefined {
  return blocks.find(block => isHighlighted(block, highlight));
}

/** Scroll that shows the label line and as much of the block as fits, moving as little as possible. */
export function revealOption(block: OptionBlock, window: ScrollWindow): number {
  const { scroll, viewport } = window;
  const atItsEnd = block.end - viewport;
  const lowest = Math.max(Math.min(block.start, atItsEnd), block.labelLine - viewport + 1);
  const highest = Math.min(Math.max(block.start, atItsEnd), block.labelLine);

  return Math.max(clamp(scroll, lowest, highest), 0);
}

/** Whether the option's label line is on screen. */
export function isLabelInView({ labelLine }: OptionBlock, { scroll, viewport }: ScrollWindow): boolean {
  return labelLine >= scroll && labelLine < scroll + viewport;
}

function inView(block: OptionBlock, { scroll, viewport }: ScrollWindow): boolean {
  return block.end > scroll && block.start < scroll + viewport;
}

/** The block has lines past the edge the move goes toward. */
function continuesPast(block: OptionBlock, { scroll, viewport }: ScrollWindow, delta: -1 | 1): boolean {
  return delta === 1 ? block.end > scroll + viewport : block.start < scroll;
}

/** Moves the highlight to the next option, or scrolls where there is more to read first. */
export function stepGatePanel({ blocks, highlight, window, delta }: GatePanelMove): GatePanelStep {
  const index = blocks.findIndex(block => isHighlighted(block, highlight));
  const current = blocks[index];
  const scrolled = { highlight, scroll: scrolledBy(window, delta) };
  if (current === undefined) {
    return scrolled;
  }
  const next = blocks[index + delta];
  if (!inView(current, window)) {
    const leftBehind = delta === 1 && next === undefined && current.end <= window.scroll;

    return leftBehind ? scrolled : { highlight, scroll: revealOption(current, window) };
  }
  if (continuesPast(current, window, delta) || next === undefined) {
    return scrolled;
  }

  return { highlight: { question: next.question, option: next.option }, scroll: revealOption(next, window) };
}
