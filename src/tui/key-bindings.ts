import type { Key } from 'ink';

export type KeyAction =
  | 'up'
  | 'down'
  | 'open-view'
  | 'queue-up'
  | 'queue-down'
  | 'queue-top'
  | 'queue-bottom'
  | 'scroll-up'
  | 'scroll-down'
  | 'tab-prev'
  | 'tab-next'
  | 'back'
  | 'approve'
  | 'reply'
  | 'reply-editor'
  | 'talk'
  | 'new'
  | 'open'
  | 'copy'
  | 'file'
  | 'pause'
  | 'stop'
  | 'clean'
  | 'all'
  | 'graph'
  | 'graph-scroll-up'
  | 'graph-scroll-down'
  | 'graph-close'
  | 'help'
  | 'quit'
  | 'confirm-yes'
  | 'confirm-no';

/**
 * list: the task list. view: the full-screen task view. confirm: the "Approve <stage> for <id>? y/n" prompt.
 * graph: the workflow graph overlay opened with g.
 */
export type KeyScope = 'list' | 'view' | 'confirm' | 'graph';

export interface FooterEntry {
  /** Key text in the footer; may differ from the overlay's `key` (for example 'up/down'). */
  readonly key: string;
  readonly label: string;
}

export interface KeyBinding {
  readonly action: KeyAction;
  /** Where the binding is active. */
  readonly scopes: readonly KeyScope[];
  /** How the key is shown in the ? overlay. */
  readonly key: string;
  /** One line for the ? overlay; under 70 characters so the overlay does not wrap it. */
  readonly description: string;
  /** Present only on rows the footer shows. */
  readonly footer?: FooterEntry;
  readonly matches: (input: string, key: Key) => boolean;
}

function char(expected: string): KeyBinding['matches'] {
  return (input, key) => input === expected && !key.ctrl && !key.meta;
}

const LIST: readonly KeyScope[] = ['list'];
const VIEW: readonly KeyScope[] = ['view'];
const BOTH: readonly KeyScope[] = ['list', 'view'];
const CONFIRM: readonly KeyScope[] = ['confirm'];
const GRAPH: readonly KeyScope[] = ['graph'];

/** Plain arrows select; with shift or option they reorder, so one press never does both. */
function plainArrow(key: Key, direction: 'upArrow' | 'downArrow'): boolean {
  return key[direction] && !key.shift && !key.meta;
}

function modifiedArrow(key: Key, direction: 'upArrow' | 'downArrow'): boolean {
  return key[direction] && (key.shift || key.meta);
}

/**
 * Shown under the list keys in the ? overlay; the README repeats it verbatim. Each line stays under 70
 * characters so the overlay does not wrap it.
 */
export const REORDER_TERMINAL_NOTE = [
  'K, J, T and B reorder in every terminal.',
  'shift+up/down send ESC[1;2A and ESC[1;2B.',
  'option+up/down send ESC[1;3A and ESC[1;3B, or ESC ESC[A/B.',
  'shift+home/end send ESC[1;2H and ESC[1;2F.',
  'iTerm2: not yet confirmed; use K/J/T/B if a key does nothing.',
  'Terminal.app: not yet confirmed; use K/J/T/B if a key does nothing.',
  'Cmd+arrow never reaches fac; macOS terminals keep it.',
].join('\n');

/** The single source of truth for keys: the footer, the ? overlay and the dispatcher all read this table. */
export const KEY_BINDINGS: readonly KeyBinding[] = [
  {
    action: 'up',
    scopes: LIST,
    key: 'up/k',
    description: 'Select the previous task',
    footer: { key: 'up/down', label: 'move' },
    matches: (input, key) => plainArrow(key, 'upArrow') || char('k')(input, key),
  },
  {
    action: 'down',
    scopes: LIST,
    key: 'down/j',
    description: 'Select the next task',
    matches: (input, key) => plainArrow(key, 'downArrow') || char('j')(input, key),
  },
  {
    action: 'open-view',
    scopes: LIST,
    key: 'enter',
    description: 'Open the selected task in the task view',
    footer: { key: 'enter', label: 'open' },
    matches: (_input, key) => key.return,
  },
  {
    action: 'queue-up',
    scopes: LIST,
    key: 'K/shift+up',
    description: 'Move the queued task up one place',
    footer: { key: 'J/K', label: 'reorder' },
    matches: (input, key) => modifiedArrow(key, 'upArrow') || char('K')(input, key),
  },
  {
    action: 'queue-down',
    scopes: LIST,
    key: 'J/shift+down',
    description: 'Move the queued task down one place',
    matches: (input, key) => modifiedArrow(key, 'downArrow') || char('J')(input, key),
  },
  {
    action: 'queue-top',
    scopes: LIST,
    key: 'T/shift+home',
    description: 'Move the queued task to the top of the queue',
    matches: (input, key) => (key.home && key.shift) || char('T')(input, key),
  },
  {
    action: 'queue-bottom',
    scopes: LIST,
    key: 'B/shift+end',
    description: 'Move the queued task to the bottom of the queue',
    matches: (input, key) => (key.end && key.shift) || char('B')(input, key),
  },
  {
    action: 'scroll-up',
    scopes: VIEW,
    key: 'up/k',
    description: 'Scroll up one line; on Overview, select the previous link',
    footer: { key: 'up/down', label: 'scroll' },
    matches: (input, key) => key.upArrow || char('k')(input, key),
  },
  {
    action: 'scroll-down',
    scopes: VIEW,
    key: 'down/j',
    description: 'Scroll down one line; on Overview, select the next link',
    matches: (input, key) => key.downArrow || char('j')(input, key),
  },
  {
    action: 'tab-prev',
    scopes: VIEW,
    key: 'left/h',
    description: 'Show the previous tab',
    footer: { key: 'left/right', label: 'tab' },
    matches: (input, key) => key.leftArrow || char('h')(input, key),
  },
  {
    action: 'tab-next',
    scopes: VIEW,
    key: 'right/l',
    description: 'Show the next tab',
    matches: (input, key) => key.rightArrow || char('l')(input, key),
  },
  {
    action: 'back',
    scopes: VIEW,
    key: 'esc',
    description: 'Close the task view and return to the task list',
    footer: { key: 'esc', label: 'back' },
    matches: (_input, key) => key.escape,
  },
  {
    action: 'approve',
    scopes: BOTH,
    key: 'a',
    description: 'Approve the gate the task waits on (asks y/n first)',
    footer: { key: 'a', label: 'approve' },
    matches: char('a'),
  },
  { action: 'reply', scopes: BOTH, key: 'r', description: 'Reply to the gate with a one-line answer', matches: char('r') },
  {
    action: 'reply-editor',
    scopes: BOTH,
    key: 'R',
    description: 'Reply to the gate with a longer answer written in $EDITOR',
    matches: char('R'),
  },
  {
    action: 'talk',
    scopes: BOTH,
    key: 't',
    description: 'Send a one-line message to the agent without changing the task state',
    footer: { key: 't', label: 'talk' },
    matches: char('t'),
  },
  {
    action: 'new',
    scopes: LIST,
    key: 'n',
    description: 'New task in $EDITOR: first line is the title, the rest is the brief',
    matches: char('n'),
  },
  {
    action: 'open',
    scopes: BOTH,
    key: 'o',
    description: 'Open the agent session (pause first); on Overview, open the link',
    matches: char('o'),
  },
  {
    action: 'copy',
    scopes: BOTH,
    key: 'c',
    description: 'Copy the session resume command; on Overview, copy the link',
    matches: char('c'),
  },
  {
    action: 'file',
    scopes: BOTH,
    key: 'f',
    description: 'Open a task file in $EDITOR; press again for the next',
    matches: char('f'),
  },
  {
    action: 'pause',
    scopes: BOTH,
    key: 'p',
    description: 'Pause after this turn; start a queued task, or resume a paused one',
    matches: char('p'),
  },
  {
    action: 'stop',
    scopes: BOTH,
    key: 's',
    description: 'Kill the running stage now; the task pauses',
    matches: char('s'),
  },
  {
    action: 'clean',
    scopes: BOTH,
    key: 'x',
    description: 'Remove the task worktree (the branch is kept)',
    matches: char('x'),
  },
  { action: 'all', scopes: LIST, key: 'A', description: 'Show or hide done tasks', matches: char('A') },
  {
    action: 'graph',
    scopes: LIST,
    key: 'g',
    description: 'Show the workflow graph (esc closes it)',
    footer: { key: 'g', label: 'graph' },
    matches: char('g'),
  },
  {
    action: 'graph-scroll-up',
    scopes: GRAPH,
    key: 'up/k',
    description: 'Scroll the graph up',
    matches: (input, key) => key.upArrow || char('k')(input, key),
  },
  {
    action: 'graph-scroll-down',
    scopes: GRAPH,
    key: 'down/j',
    description: 'Scroll the graph down',
    matches: (input, key) => key.downArrow || char('j')(input, key),
  },
  { action: 'graph-close', scopes: GRAPH, key: 'esc', description: 'Close the graph', matches: (_input, key) => key.escape },
  {
    action: 'help',
    scopes: BOTH,
    key: '?',
    description: 'Show this help',
    footer: { key: '?', label: 'help' },
    matches: char('?'),
  },
  { action: 'quit', scopes: BOTH, key: 'q', description: 'Quit (tasks keep running)', matches: char('q') },
  {
    action: 'confirm-yes',
    scopes: CONFIRM,
    key: 'y',
    description: 'Approve the gate',
    footer: { key: 'y', label: 'approve' },
    matches: char('y'),
  },
  {
    action: 'confirm-no',
    scopes: CONFIRM,
    key: 'n/esc',
    description: 'Cancel and leave the task unchanged',
    footer: { key: 'n/esc', label: 'cancel' },
    matches: (input, key) => key.escape || char('n')(input, key),
  },
];

/** Bindings active in one scope, in table order. */
export function bindingsInScope(scope: KeyScope): readonly KeyBinding[] {
  return KEY_BINDINGS.filter((binding) => binding.scopes.includes(scope));
}

/** First binding in `scope` whose matcher accepts the key. */
export function resolveKeyAction(input: string, key: Key, scope: KeyScope): KeyAction | undefined {
  return bindingsInScope(scope).find((binding) => binding.matches(input, key))?.action;
}

/** The one-line footer of a scope: its bindings that carry a footer entry, in table order. */
export function footerText(scope: KeyScope): string {
  return bindingsInScope(scope)
    .flatMap((binding) => (binding.footer === undefined ? [] : [`${binding.footer.key} ${binding.footer.label}`]))
    .join('  ');
}
