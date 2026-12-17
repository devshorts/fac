import { Box } from 'ink';

import type { GateFooter } from './gate-footer.js';
import type { HelpSection, HelpSectionId } from './key-binding.js';
import type { KeyScope } from './key-scopes.js';
import type { PauseKeyEffect } from './pause-key.js';
import type { helpLayout } from './screen-layout.js';

import { Card } from './card.js';
import {
  DEFAULT_KEY_BINDINGS,
  type FooterItem,
  type FooterState,
  type HelpRow,
  type KeyBindingSet,
} from './key-binding-set.js';
import { useKeyBindings } from './key-bindings-context.js';
import { HELP_SECTIONS, type KeyAction, REORDER_TERMINAL_NOTE } from './key-bindings.js';
import { StyledLineText } from './text/styled-line.js';
import { EMPTY_LINE, span, type Span, type StyledLine } from './text/styled-text.js';
import { TextViewport } from './text/text-viewport.js';
import { clipSpans, indented, wrapSpans } from './text/word-wrap.js';

const KEY_COLUMN_GAP = 2;

const MAX_KEY_TEXT_WIDTH = 'J/shift+down/alt+down'.length;

const LONGEST_DEFAULT_KEY_TEXT = Math.max(
  ...HELP_SECTIONS.flatMap(section => DEFAULT_KEY_BINDINGS.helpRows(section.id)).map(row => row.key.length)
);

/** Fits the default keys up to the cap; longer keys take a line of their own. */
const KEY_COLUMN_WIDTH = Math.min(LONGEST_DEFAULT_KEY_TEXT, MAX_KEY_TEXT_WIDTH) + KEY_COLUMN_GAP;

const REORDER_ACTIONS: ReadonlySet<KeyAction> = new Set<KeyAction>([
  'queue-up',
  'queue-down',
  'queue-top',
  'queue-bottom',
]);

/** How to select text while mouse mode is on, naming the key that turns it off when there is one. */
export function mouseNote(keys: KeyBindingSet): string {
  const key = keys.firstKey('toggle-mouse', 'dashboard');
  const turnOff = key === undefined ? '' : `; ${key} turns mouse mode off`;

  return `While mouse mode is on, Option-drag selects text in iTerm2${turnOff}.`;
}

function rowLines({ key, description }: HelpRow, width: number): StyledLine[] {
  const descriptionSpan = span(description, 'text');
  if (key.length + KEY_COLUMN_GAP > KEY_COLUMN_WIDTH) {
    return [
      ...wrapSpans([span(key, 'cyan')], { width, indent: 0 }),
      ...indented([descriptionSpan], { indent: KEY_COLUMN_WIDTH, width }),
    ];
  }

  return wrapSpans([span(key.padEnd(KEY_COLUMN_WIDTH), 'cyan'), descriptionSpan], { width, indent: KEY_COLUMN_WIDTH });
}

function dimLines(text: string, width: number): StyledLine[] {
  return text.split('\n').flatMap(line => wrapSpans([span(line, 'dim')], { width, indent: 0 }));
}

/** The note names the default reorder keys, so it goes once the user sets any of them. */
function showsReorderNote(id: HelpSectionId, keys: KeyBindingSet): boolean {
  if (id !== 'list') {
    return false;
  }

  return !keys.inScope('dashboard').some(({ row, source }) => source === 'user' && REORDER_ACTIONS.has(row.action));
}

function sectionLines(section: HelpSection, width: number, keys: KeyBindingSet): StyledLine[] {
  return [
    { spans: clipSpans([span(section.heading, 'bright', { bold: true })], width) },
    ...keys.helpRows(section.id).flatMap(row => rowLines(row, width)),
    ...(showsReorderNote(section.id, keys) ? dimLines(REORDER_TERMINAL_NOTE, width) : []),
    EMPTY_LINE,
  ];
}

/**
 * The ? overlay text: each help section's bold heading and its rows (key cyan, description), then the mouse note and,
 * when the user's file sets a key, where the file is.
 */
export function helpLines(width: number, keys: KeyBindingSet): StyledLine[] {
  const file = keys.customKeysFile;

  return [
    ...HELP_SECTIONS.flatMap(section => sectionLines(section, width, keys)),
    ...dimLines(mouseNote(keys), width),
    ...(file === undefined ? [] : dimLines(`Custom keys from ${file}; fac keys lists them.`, width)),
  ];
}

export interface HelpOverlayProps {
  readonly layout: ReturnType<typeof helpLayout>;
  /** First visible line, already clamped. */
  readonly scroll: number;
}

export function HelpOverlay({ layout, scroll }: HelpOverlayProps) {
  const keys = useKeyBindings();

  return (
    <Card focused={false} width={layout.box.width} height={layout.box.height}>
      <TextViewport
        lines={helpLines(layout.width, keys)}
        scroll={scroll}
        height={layout.viewport}
        emptyText=""
        position={false}
      />
    </Card>
  );
}

function footerSpans(items: readonly FooterItem[]): Span[] {
  return items.flatMap((item, index) => [
    ...(index === 0 ? [] : [span('  ', 'dim')]),
    span(item.key, 'cyan'),
    span(` ${item.label}`, 'dim'),
  ]);
}

export interface KeyFooterProps extends GateFooter {
  readonly scope: KeyScope;
  /** The text input of the scope holds nothing to send. */
  readonly inputEmpty: boolean;
  /** A task is selected and is neither done nor cancelled. */
  readonly taskCancellable: boolean;
  /** The tab on screen has several panes. */
  readonly severalPanes: boolean;
  /** Labels that replace the key table's. */
  readonly labels: FooterState['labels'];
  /** What the pause key does to the selected task; undefined leaves its item out. */
  readonly pauseEffect: PauseKeyEffect | undefined;
  readonly width: number;
  /** Whether the focused input is a vim line in INSERT, which takes esc before the key table does. */
  readonly inserting: boolean;
}

/** The keys of the focused level on one row: key cyan, label dim, cut to the width. */
export function KeyFooter({ scope, lead, width, inserting, ...state }: KeyFooterProps) {
  const bound = useKeyBindings().footer(scope, state);
  const own = inserting ? bound.map(item => (item.key === 'esc' ? { ...item, label: 'normal mode' } : item)) : bound;
  const items = lead === undefined ? own : [lead, ...own];

  return (
    <Box height={1} overflow="hidden" flexShrink={0}>
      <StyledLineText line={{ spans: clipSpans(footerSpans(items), width) }} />
    </Box>
  );
}
