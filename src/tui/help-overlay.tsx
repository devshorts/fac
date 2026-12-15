import { Box } from 'ink';

import {
  footerEntries,
  HELP_SECTIONS,
  KEY_BINDINGS,
  REORDER_TERMINAL_NOTE,
  type HelpSectionId,
  type KeyBinding,
  type KeyScope,
} from './key-bindings.js';
import type { helpLayout } from './screen-layout.js';
import { StyledLineText } from './styled-line.js';
import { EMPTY_LINE, span, type Span, type StyledLine } from './styled-text.js';
import { TextViewport } from './text-viewport.js';
import { BORDER_COLOR } from './theme.js';
import { clipSpans, wrapSpans } from './word-wrap.js';

const KEY_COLUMN_WIDTH = Math.max(...KEY_BINDINGS.map((binding) => binding.key.length)) + 2;

export const MOUSE_NOTE = 'While mouse mode is on, Option-drag selects text in iTerm2; M turns mouse mode off.';

function bindingLines(binding: KeyBinding, width: number): StyledLine[] {
  const spans = [span(binding.key.padEnd(KEY_COLUMN_WIDTH), 'cyan'), span(binding.description, 'text')];
  return wrapSpans(spans, { width, indent: KEY_COLUMN_WIDTH });
}

/** Dim lines printed below a section's keys. */
const SECTION_NOTES: Partial<Record<HelpSectionId, string>> = { list: REORDER_TERMINAL_NOTE };

function noteLines(id: HelpSectionId, width: number): StyledLine[] {
  const note = SECTION_NOTES[id];
  if (note === undefined) return [];
  return note.split('\n').flatMap((line) => wrapSpans([span(line, 'dim')], { width, indent: 0 }));
}

function sectionLines(section: (typeof HELP_SECTIONS)[number], width: number): StyledLine[] {
  const rows = KEY_BINDINGS.filter((binding) => binding.helpSection === section.id);
  return [
    { spans: clipSpans([span(section.heading, 'bright', { bold: true })], width) },
    ...rows.flatMap((binding) => bindingLines(binding, width)),
    ...noteLines(section.id, width),
    EMPTY_LINE,
  ];
}

/** The ? overlay text: each help section's bold heading and its rows (key cyan, description), then the mouse note. */
export function helpLines(width: number): StyledLine[] {
  const note = wrapSpans([span(MOUSE_NOTE, 'dim')], { width, indent: 0 });
  return [...HELP_SECTIONS.flatMap((section) => sectionLines(section, width)), ...note];
}

export interface HelpOverlayProps {
  readonly layout: ReturnType<typeof helpLayout>;
  /** First visible line, already clamped. */
  readonly scroll: number;
}

export function HelpOverlay({ layout, scroll }: HelpOverlayProps) {
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={BORDER_COLOR}
      paddingX={1}
      width={layout.box.width}
      height={layout.box.height}
      overflow="hidden"
      flexShrink={0}
    >
      <TextViewport lines={helpLines(layout.width)} scroll={scroll} height={layout.viewport} emptyText="" position={false} />
    </Box>
  );
}

function footerSpans(scope: KeyScope): Span[] {
  return footerEntries(scope).flatMap((entry, index) => [
    ...(index === 0 ? [] : [span('  ', 'dim')]),
    span(entry.key, 'cyan'),
    span(` ${entry.label}`, 'dim'),
  ]);
}

export interface KeyFooterProps {
  readonly scope: KeyScope;
  readonly width: number;
}

/** The keys of the focused level on one row: key cyan, label dim, cut to the width. */
export function KeyFooter({ scope, width }: KeyFooterProps) {
  return (
    <Box height={1} overflow="hidden" flexShrink={0}>
      <StyledLineText line={{ spans: clipSpans(footerSpans(scope), width) }} />
    </Box>
  );
}
