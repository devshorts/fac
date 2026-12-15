import type { Key } from 'ink';

export type KeyAction =
  | 'up'
  | 'down'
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
  | 'help'
  | 'quit';

export interface KeyBinding {
  readonly action: KeyAction;
  /** How the key is shown to the user. */
  readonly key: string;
  /** One or two words for the footer. */
  readonly label: string;
  /** One line for the help overlay. */
  readonly description: string;
  readonly matches: (input: string, key: Key) => boolean;
}

function char(expected: string): KeyBinding['matches'] {
  return (input, key) => input === expected && !key.ctrl && !key.meta;
}

/** The single source of truth for keys: the footer, the ? overlay and the dispatcher all read this table. */
export const KEY_BINDINGS: readonly KeyBinding[] = [
  {
    action: 'up',
    key: 'up/k',
    label: 'select',
    description: 'Select the previous task',
    matches: (input, key) => key.upArrow || char('k')(input, key),
  },
  {
    action: 'down',
    key: 'down/j',
    label: 'select',
    description: 'Select the next task',
    matches: (input, key) => key.downArrow || char('j')(input, key),
  },
  {
    action: 'approve',
    key: 'enter',
    label: 'approve',
    description: 'Approve the gate the selected task is waiting on',
    matches: (_input, key) => key.return,
  },
  { action: 'reply', key: 'r', label: 'reply', description: 'Reply to the gate with a one-line answer', matches: char('r') },
  {
    action: 'reply-editor',
    key: 'R',
    label: 'reply in editor',
    description: 'Reply to the gate with a longer answer written in $EDITOR',
    matches: char('R'),
  },
  {
    action: 'talk',
    key: 't',
    label: 'talk',
    description: 'Send a one-line message to the agent without changing the task state',
    matches: char('t'),
  },
  {
    action: 'new',
    key: 'n',
    label: 'new',
    description: 'New task in $EDITOR: first line is the title, the rest is the brief',
    matches: char('n'),
  },
  {
    action: 'open',
    key: 'o',
    label: 'open',
    description: 'Open the latest agent session in claude/agy (pause or stop the task first)',
    matches: char('o'),
  },
  {
    action: 'copy',
    key: 'c',
    label: 'copy resume',
    description: 'Copy the command that resumes the latest agent session',
    matches: char('c'),
  },
  {
    action: 'file',
    key: 'f',
    label: 'file',
    description: 'Open a task file (plan.md, questions.md, ...) in $EDITOR; press again for the next',
    matches: char('f'),
  },
  {
    action: 'pause',
    key: 'p',
    label: 'pause/resume',
    description: 'Pause after this turn; start a new task, or resume a paused, blocked or failed one',
    matches: char('p'),
  },
  { action: 'stop', key: 's', label: 'stop', description: 'Kill the running stage now; the task pauses', matches: char('s') },
  {
    action: 'clean',
    key: 'x',
    label: 'clean',
    description: 'Remove the task worktree (the branch is kept)',
    matches: char('x'),
  },
  { action: 'all', key: 'a', label: 'all', description: 'Show or hide done tasks', matches: char('a') },
  { action: 'help', key: '?', label: 'help', description: 'Show this help', matches: char('?') },
  { action: 'quit', key: 'q', label: 'quit', description: 'Quit (tasks keep running)', matches: char('q') },
];

export function resolveKeyAction(input: string, key: Key): KeyAction | undefined {
  return KEY_BINDINGS.find((binding) => binding.matches(input, key))?.action;
}
