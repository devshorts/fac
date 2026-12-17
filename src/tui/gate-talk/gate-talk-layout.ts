import type { ChatBlock } from '../../views/chat-model.js';

import { clamp } from '../clamp.js';
import { type LineEditorState } from '../line-editor.js';
import { lineInputRowCount } from '../line-input-spans.js';
import { BOX_CHROME_ROWS, innerWidth, inputTextRows } from '../screen-layout.js';
import { chatLines } from '../task-view/chat-lines.js';
import { FOLLOW } from '../task-view/task-view-state.js';
import { type ScrollWindow, scrollWindow } from '../text/scroll-window.js';
import { span, type StyledLine } from '../text/styled-text.js';
import { wrapSpans } from '../text/word-wrap.js';

export const GATE_TALK_TEXT = 'Talking keeps the gate open; submitting or replying moves the task on';
/** Narrower than this, the text takes at least two rows. */
const GATE_TALK_TEXT_WIDTH = 73;
const MIN_QUESTION_ROWS = 2;

/** Terminal rows of each part of the detail pane, from the top down; together they fill it. */
export interface GateTalkLayout {
  /** At least 2. */
  readonly questionRows: number;
  readonly textRows: number;
  /** 0 without messages, and in a pane that has no row left for them. */
  readonly conversationRows: number;
  /** Outer rows of the input box. */
  readonly inputRows: number;
}

export interface GateTalkLayoutRequest {
  /** Text rows of the detail pane, at least 8. */
  readonly detailRows: number;
  /** Text columns of the detail pane. */
  readonly width: number;
  /** Lines of the conversation. */
  readonly lineCount: number;
  /** Wrapped rows of the draft. */
  readonly draftRows: number;
}

/** The conversation and its window, with the rows of every part of the pane. */
export interface GateTalkPaneModel {
  readonly layout: GateTalkLayout;
  readonly lines: readonly StyledLine[];
  readonly window: ScrollWindow;
}

export interface GateTalkPaneRequest extends Pick<GateTalkLayoutRequest, 'detailRows' | 'width'> {
  readonly blocks: readonly ChatBlock[];
  readonly draft: LineEditorState;
  /** First visible line; FOLLOW stays at the end. */
  readonly scroll: number;
}

/** GATE_TALK_TEXT wrapped to the pane, never cut. */
export function gateTalkTextLines(width: number): StyledLine[] {
  return wrapSpans([span(GATE_TALK_TEXT, 'text')], { width, indent: 0 });
}

function textRowsAt(width: number): number {
  return width >= GATE_TALK_TEXT_WIDTH ? 1 : clamp(gateTalkTextLines(width).length, 2, 3);
}

/** The text and the input take what they need, then the conversation gets up to half of the rest. */
export function gateTalkLayout({ detailRows, width, lineCount, draftRows }: GateTalkLayoutRequest): GateTalkLayout {
  const textRows = textRowsAt(width);
  const minConversationRows = lineCount > 0 ? 1 : 0;
  const spareRows = detailRows - textRows - BOX_CHROME_ROWS - MIN_QUESTION_ROWS - minConversationRows;
  const inputRows = inputTextRows({ draftRows, paneRows: detailRows, spareRows }) + BOX_CHROME_ROWS;

  const rest = detailRows - textRows - inputRows;
  const conversationRows = Math.max(Math.min(lineCount, Math.floor(rest / 2), rest - MIN_QUESTION_ROWS), 0);

  return { questionRows: rest - conversationRows, textRows, conversationRows, inputRows };
}

export function buildGateTalkPane(request: GateTalkPaneRequest): GateTalkPaneModel {
  const { blocks, draft, scroll, detailRows, width } = request;
  const lines = chatLines(blocks, { width, expandTools: false });
  const draftRows = lineInputRowCount(draft, innerWidth(width));
  const layout = gateTalkLayout({ detailRows, width, lineCount: lines.length, draftRows });

  return {
    layout,
    lines,
    window: scrollWindow({ lineCount: lines.length, rows: layout.conversationRows, scroll }),
  };
}

/** The scroll `delta` lines from where the window is, or FOLLOW when nothing is left below. */
export function conversationScroll({ lineCount, rows, scroll }: ScrollWindow, delta: number): number {
  const moved = scrollWindow({ lineCount, rows, scroll: scroll + delta });

  return moved.below === 0 ? FOLLOW : moved.scroll;
}
