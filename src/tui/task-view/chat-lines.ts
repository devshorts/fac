import type { AgentChatItem } from '../../runners/runner.js';
import type { Tone } from '../text/theme.js';

import { type ChatBlock, toolRunSummary } from '../../views/chat-model.js';
import { formatToolDuration } from '../../views/duration-label.js';
import { dayBreaks, formatClock } from '../../views/timestamp-labels.js';
import { renderMarkdown } from '../text/markdown-lines.js';
import { span, type Span, type StyledLine } from '../text/styled-text.js';
import { terminalText } from '../text/terminal-text.js';
import { clipSpans, wrapSpans } from '../text/word-wrap.js';

export interface ChatLinesOptions {
  /** Columns available. */
  readonly width: number;
  /** true: each tool call on its own dim line `tool: <call> (<duration>)`; false: runs of 2+ fold to toolRunSummary. */
  readonly expandTools: boolean;
}

/** Speaker column 12 wide + 1 space; HH:MM; 2 spaces; text starts at column 20. */
export const CHAT_TEXT_COLUMN = 20;

const SPEAKER_WIDTH = 12;
/** Speaker column plus one space: where tool lines and narrow bodies start. */
const SPEAKER_COLUMN = SPEAKER_WIDTH + 1;
const NARROW_BELOW = CHAT_TEXT_COLUMN + 10;
const MIN_DASHES = 3;

function speakerSpan(name: string, tone: Tone): Span {
  return span(name.slice(0, SPEAKER_WIDTH).padEnd(SPEAKER_WIDTH), tone);
}

function dividerLine(block: Extract<ChatBlock, { kind: 'divider' }>, width: number): StyledLine {
  const head = `--- ${block.stage} ${formatClock(block.at)} `;
  const dashes = '-'.repeat(Math.max(width - head.length, MIN_DASHES));

  return { spans: clipSpans([span(head + dashes, 'dim')], width) };
}

function messageLines(block: Extract<ChatBlock, { kind: 'message' }>, width: number): StyledLine[] {
  const narrow = width < NARROW_BELOW;
  const column = narrow ? SPEAKER_COLUMN : CHAT_TEXT_COLUMN;
  const speaker = speakerSpan(block.name, block.speaker === 'you' ? 'cyan' : 'magenta');
  const clock = narrow ? [] : [span(formatClock(block.at), 'dim'), span('  ', 'text')];
  const header = [speaker, span(' ', 'text'), ...clock];
  const body = renderMarkdown(block.text.split('\n'), width - column);
  const indent = span(' '.repeat(column), 'text');
  const [first, ...rest] = body;

  return [
    { spans: clipSpans([...header, ...(first?.spans ?? [])], width) },
    ...rest.map(line => ({ spans: line.spans.length === 0 ? [] : [indent, ...line.spans] })),
  ];
}

function toolCallLine(call: AgentChatItem): string {
  return call.durationMs === undefined
    ? `tool: ${call.text}`
    : `tool: ${call.text} (${formatToolDuration(call.durationMs)})`;
}

function toolLines(block: Extract<ChatBlock, { kind: 'tools' }>, options: ChatLinesOptions): StyledLine[] {
  const expanded = block.calls.length === 1 || options.expandTools;
  const texts = expanded ? block.calls.map(toolCallLine) : [toolRunSummary(block.calls.map(call => call.text))];
  const indent = span(' '.repeat(SPEAKER_COLUMN), 'text');

  return texts.flatMap(text =>
    wrapSpans([indent, span(text, 'dim')], { width: options.width, indent: SPEAKER_COLUMN })
  );
}

function thinkingLine(block: Extract<ChatBlock, { kind: 'thinking' }>, width: number): StyledLine {
  const spans = [
    speakerSpan(block.name, 'magenta'),
    span(' ', 'text'),
    span('...', 'yellow', { bold: true }),
    span(' ', 'text'),
    span('thinking', 'dim'),
  ];

  return { spans: clipSpans(spans, width) };
}

function blockLines(block: ChatBlock, options: ChatLinesOptions): StyledLine[] {
  switch (block.kind) {
    case 'divider':
      return [dividerLine(block, options.width)];
    case 'message':
      return messageLines(block, options.width);
    case 'tools':
      return toolLines(block, options);
    case 'thinking':
      return [thinkingLine(block, options.width)];
    case 'failure':
      return wrapSpans([span(terminalText(block.text), 'red')], { width: options.width, indent: 0 });
  }
}

function dayLine(day: string, width: number): StyledLine {
  return { spans: clipSpans([span(day, 'dim')], width) };
}

/** Every returned line is at most `options.width` columns. A dim date line starts each day. */
export function chatLines(blocks: readonly ChatBlock[], options: ChatLinesOptions): StyledLine[] {
  const days = dayBreaks(blocks, block => ('at' in block ? block.at : undefined));

  return blocks.flatMap((block, index) => {
    const day = days[index];
    const lines = blockLines(block, options);

    return day === undefined ? lines : [dayLine(day, options.width), ...lines];
  });
}
