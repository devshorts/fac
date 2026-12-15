import type { Key } from 'ink';

export type KeyAction =
  | 'up'
  | 'down'
  | 'open-view'
  | 'queue-up'
  | 'queue-down'
  | 'queue-top'
  | 'queue-bottom'
  | 'split-narrow'
  | 'split-widen'
  | 'split-reset'
  | 'nav-up'
  | 'nav-down'
  | 'nav-left'
  | 'nav-right'
  | 'nav-back'
  | 'toggle-tools'
  | 'show-log'
  | 'send-message'
  | 'toggle-mouse'
  | 'help-close'
  | 'approve'
  | 'reply'
  | 'reply-editor'
  | 'talk'
  | 'new'
  | 'open'
  | 'copy'
  | 'file'
  | 'pause'
  | 'resume-from'
  | 'stop'
  | 'cancel-task'
  | 'clean'
  | 'all'
  | 'graph'
  | 'graph-scroll-up'
  | 'graph-scroll-down'
  | 'graph-tab'
  | 'graph-close'
  | 'help'
  | 'quit'
  | 'confirm-yes'
  | 'confirm-no'
  | 'stage-prev'
  | 'stage-next'
  | 'stage-resume'
  | 'stage-cancel'
  | 'focus-prompt'
  | 'toggle-internals'
  | 'refresh-changes'
  | 'send-prompt'
  | 'leave-prompt'
  | 'form-prev'
  | 'form-next'
  | 'form-pick'
  | 'form-cancel'
  | 'form-submit-text';

/** Actions a text input (Chat, the dashboard prompt, the form's LineInput) handles itself instead of keyActionHandlers. */
export type InputOnlyAction = 'send-message' | 'send-prompt' | 'form-submit-text';

/** The task view's focus levels: tab bar, inside Overview, inside Brief/Log, Files list, Files reader, Chat input. */
export type ViewKeyScope = 'tabs' | 'overview' | 'text' | 'files' | 'reader' | 'input';

/**
 * list: the task list. prompt: the quick prompt in the dashboard detail pane. confirm: the
 * "Approve <stage> for <id>? y/n" prompt. help: the ? overlay.
 * graph: the graph overlay opened with g, with its workflow and files tabs.
 * stage-pick: the "Resume <id> from:" stage picker opened with b.
 * new-task-text / new-task-choice: the new-task form's typed steps (title, one-line brief)
 * and its pick-one steps (brief, size, start).
 */
export type KeyScope =
  | 'list'
  | 'prompt'
  | ViewKeyScope
  | 'confirm'
  | 'help'
  | 'graph'
  | 'stage-pick'
  | 'new-task-text'
  | 'new-task-choice';

/** Scopes where the one-letter task keys work; not 'input', where letters are text. */
export const TASK_KEY_SCOPES: readonly KeyScope[] = ['list', 'tabs', 'overview', 'text', 'files', 'reader'];

/** The ? overlay section of a row. Every row names exactly one, so sections partition the table by construction. */
export type HelpSectionId =
  | 'list'
  | 'prompt'
  | 'new-task'
  | 'tabs'
  | 'inside-tab'
  | 'files'
  | 'input'
  | 'everywhere'
  | 'confirm'
  | 'stage-pick'
  | 'graph'
  | 'help';

export const HELP_SECTIONS: readonly { readonly id: HelpSectionId; readonly heading: string }[] = [
  { id: 'list', heading: 'In the task list' },
  { id: 'prompt', heading: 'In the task list: prompt' },
  { id: 'new-task', heading: 'In the new-task form' },
  { id: 'tabs', heading: 'Task view: tab bar' },
  { id: 'inside-tab', heading: 'Task view: inside a tab' },
  { id: 'files', heading: 'Task view: Files' },
  { id: 'input', heading: 'Task view: Chat input' },
  { id: 'everywhere', heading: 'In the list and the task view' },
  { id: 'confirm', heading: 'In the approve prompt' },
  { id: 'stage-pick', heading: 'In the stage picker' },
  { id: 'graph', heading: 'In the graph' },
  { id: 'help', heading: 'In this help' },
];

export interface FooterEntry {
  /** Key text in the footer; may differ from the overlay's `key` (for example 'up/down'). */
  readonly key: string;
  readonly label: string;
  /** Footer scopes; defaults to all of the binding's scopes. */
  readonly scopes?: readonly KeyScope[];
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
  readonly helpSection: HelpSectionId;
  readonly matches: (input: string, key: Key) => boolean;
}

type Matcher = KeyBinding['matches'];

function char(expected: string): Matcher {
  return (input, key) => input === expected && !key.ctrl && !key.meta;
}

const up: Matcher = (input, key) => key.upArrow || char('k')(input, key);
const down: Matcher = (input, key) => key.downArrow || char('j')(input, key);
const escape: Matcher = (_input, key) => key.escape;
const enter: Matcher = (_input, key) => key.return;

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

const LIST: readonly KeyScope[] = ['list'];
const TABS: readonly KeyScope[] = ['tabs'];
const VIEW_TASK_KEY_SCOPES: readonly KeyScope[] = ['tabs', 'overview', 'text', 'files', 'reader'];
const CONFIRM: readonly KeyScope[] = ['confirm'];
const HELP: readonly KeyScope[] = ['help'];
const GRAPH: readonly KeyScope[] = ['graph'];
const STAGE_PICK: readonly KeyScope[] = ['stage-pick'];
const INPUT: readonly KeyScope[] = ['input'];
const PROMPT: readonly KeyScope[] = ['prompt'];
const LIST_AND_TABS: readonly KeyScope[] = ['list', 'tabs'];
const FORM_TEXT: readonly KeyScope[] = ['new-task-text'];
const FORM_CHOICE: readonly KeyScope[] = ['new-task-choice'];

const LIST_ROWS: readonly KeyBinding[] = [
  {
    action: 'up',
    scopes: LIST,
    key: 'up/k',
    description: 'Select the previous task',
    footer: { key: 'up/down', label: 'move' },
    helpSection: 'list',
    matches: (input, key) => plainArrow(key, 'upArrow') || char('k')(input, key),
  },
  {
    action: 'down',
    scopes: LIST,
    key: 'down/j',
    description: 'Select the next task',
    helpSection: 'list',
    matches: (input, key) => plainArrow(key, 'downArrow') || char('j')(input, key),
  },
  {
    action: 'open-view',
    scopes: LIST,
    key: 'enter',
    description: 'Open the selected task in the task view',
    footer: { key: 'enter', label: 'open' },
    helpSection: 'list',
    matches: enter,
  },
  {
    action: 'queue-up',
    scopes: LIST,
    key: 'K/shift+up',
    description: 'Move the queued task up one place',
    footer: { key: 'J/K', label: 'reorder' },
    helpSection: 'list',
    matches: (input, key) => modifiedArrow(key, 'upArrow') || char('K')(input, key),
  },
  {
    action: 'queue-down',
    scopes: LIST,
    key: 'J/shift+down',
    description: 'Move the queued task down one place',
    helpSection: 'list',
    matches: (input, key) => modifiedArrow(key, 'downArrow') || char('J')(input, key),
  },
  {
    action: 'queue-top',
    scopes: LIST,
    key: 'T/shift+home',
    description: 'Move the queued task to the top of the queue',
    helpSection: 'list',
    matches: (input, key) => (key.home && key.shift) || char('T')(input, key),
  },
  {
    action: 'queue-bottom',
    scopes: LIST,
    key: 'B/shift+end',
    description: 'Move the queued task to the bottom of the queue',
    helpSection: 'list',
    matches: (input, key) => (key.end && key.shift) || char('B')(input, key),
  },
  {
    action: 'focus-prompt',
    scopes: LIST,
    key: 'm',
    description: 'Type a message to the selected task in the detail pane',
    footer: { key: 'm', label: 'say' },
    helpSection: 'list',
    matches: char('m'),
  },
  {
    action: 'toggle-internals',
    scopes: LIST,
    key: 'i',
    description: 'Show or hide branch, worktree, session and resume in the pane',
    helpSection: 'list',
    matches: char('i'),
  },
  {
    action: 'refresh-changes',
    scopes: LIST,
    key: 'u',
    description: 'Count the changed files and lines of the selected task again',
    helpSection: 'list',
    matches: char('u'),
  },
];

const PROMPT_ROWS: readonly KeyBinding[] = [
  {
    action: 'send-prompt',
    scopes: PROMPT,
    key: 'enter',
    description: 'Send: resume a blocked task, reply at a gate, or say to a run',
    footer: { key: 'enter', label: 'send' },
    helpSection: 'prompt',
    matches: enter,
  },
  {
    action: 'up',
    scopes: PROMPT,
    key: 'up',
    description: 'Select the previous task',
    footer: { key: 'up/down', label: 'move' },
    helpSection: 'prompt',
    matches: (_input, key) => plainArrow(key, 'upArrow'),
  },
  {
    action: 'down',
    scopes: PROMPT,
    key: 'down',
    description: 'Select the next task',
    helpSection: 'prompt',
    matches: (_input, key) => plainArrow(key, 'downArrow'),
  },
  {
    action: 'leave-prompt',
    scopes: PROMPT,
    key: 'esc',
    description: 'Leave the prompt; the draft stays',
    footer: { key: 'esc', label: 'leave prompt' },
    helpSection: 'prompt',
    matches: escape,
  },
];

const TAB_BAR_ROWS: readonly KeyBinding[] = [
  {
    action: 'nav-left',
    scopes: TABS,
    key: 'left/h',
    description: 'Show the previous tab',
    footer: { key: 'left/right', label: 'tab' },
    helpSection: 'tabs',
    matches: (input, key) => key.leftArrow || char('h')(input, key),
  },
  {
    action: 'nav-right',
    scopes: TABS,
    key: 'right/l',
    description: 'Show the next tab',
    helpSection: 'tabs',
    matches: (input, key) => key.rightArrow || char('l')(input, key),
  },
  {
    action: 'nav-down',
    scopes: TABS,
    key: 'down/j/enter',
    description: 'Focus the tab; on Chat, focus the message input',
    footer: { key: 'down', label: 'enter tab' },
    helpSection: 'tabs',
    matches: (input, key) => down(input, key) || key.return,
  },
  {
    action: 'nav-back',
    scopes: TABS,
    key: 'esc',
    description: 'Close the task view and return to the task list',
    footer: { key: 'esc', label: 'back' },
    helpSection: 'tabs',
    matches: escape,
  },
  {
    action: 'show-log',
    scopes: VIEW_TASK_KEY_SCOPES,
    key: 'L',
    description: 'Show the Log tab at the end of the output',
    helpSection: 'tabs',
    matches: char('L'),
  },
];

const INSIDE_TAB_ROWS: readonly KeyBinding[] = [
  {
    action: 'nav-up',
    scopes: ['overview'],
    key: 'up/k',
    description: 'Select the previous link; at the top, focus the tab bar',
    footer: { key: 'up/down', label: 'select link' },
    helpSection: 'inside-tab',
    matches: up,
  },
  {
    action: 'nav-down',
    scopes: ['overview'],
    key: 'down/j',
    description: 'Select the next link',
    helpSection: 'inside-tab',
    matches: down,
  },
  {
    action: 'nav-up',
    scopes: ['text'],
    key: 'up/k',
    description: 'Scroll up; at the top, focus the tab bar',
    footer: { key: 'up/down', label: 'scroll' },
    helpSection: 'inside-tab',
    matches: up,
  },
  { action: 'nav-down', scopes: ['text'], key: 'down/j', description: 'Scroll down', helpSection: 'inside-tab', matches: down },
  {
    action: 'nav-back',
    scopes: ['overview', 'text'],
    key: 'esc',
    description: 'Focus the tab bar',
    footer: { key: 'esc', label: 'back to tabs' },
    helpSection: 'inside-tab',
    matches: escape,
  },
];

const FILES_ROWS: readonly KeyBinding[] = [
  {
    action: 'nav-up',
    scopes: ['files'],
    key: 'up/k',
    description: 'Select the previous file; at the top, focus the tab bar',
    footer: { key: 'up/down', label: 'pick file' },
    helpSection: 'files',
    matches: up,
  },
  { action: 'nav-down', scopes: ['files'], key: 'down/j', description: 'Select the next file', helpSection: 'files', matches: down },
  {
    action: 'nav-right',
    scopes: ['files'],
    key: 'right/l/enter',
    description: 'Read the selected file',
    footer: { key: 'right/enter', label: 'read it' },
    helpSection: 'files',
    matches: (input, key) => key.rightArrow || key.return || char('l')(input, key),
  },
  {
    action: 'nav-back',
    scopes: ['files'],
    key: 'esc',
    description: 'Focus the tab bar',
    footer: { key: 'esc', label: 'back to tabs' },
    helpSection: 'files',
    matches: escape,
  },
  {
    action: 'nav-up',
    scopes: ['reader'],
    key: 'up/k',
    description: 'Scroll the file up',
    footer: { key: 'up/down', label: 'scroll' },
    helpSection: 'files',
    matches: up,
  },
  { action: 'nav-down', scopes: ['reader'], key: 'down/j', description: 'Scroll the file down', helpSection: 'files', matches: down },
  {
    action: 'nav-back',
    scopes: ['reader'],
    key: 'esc',
    description: 'Return to the file list',
    footer: { key: 'esc', label: 'back to files' },
    helpSection: 'files',
    matches: escape,
  },
];

const INPUT_ROWS: readonly KeyBinding[] = [
  {
    action: 'send-message',
    scopes: INPUT,
    key: 'enter',
    description: 'Send the message to the agent, like fac say',
    footer: { key: 'enter', label: 'send' },
    helpSection: 'input',
    matches: enter,
  },
  {
    action: 'nav-up',
    scopes: INPUT,
    key: 'up',
    description: 'Scroll the chat history up',
    footer: { key: 'up/down', label: 'scroll' },
    helpSection: 'input',
    matches: (_input, key) => key.upArrow,
  },
  {
    action: 'nav-down',
    scopes: INPUT,
    key: 'down',
    description: 'Scroll the chat history down',
    helpSection: 'input',
    matches: (_input, key) => key.downArrow,
  },
  {
    action: 'toggle-tools',
    scopes: ['tabs', 'input'],
    key: 'tab',
    description: 'Expand or collapse folded tool runs in Chat',
    footer: { key: 'tab', label: 'expand tools', scopes: INPUT },
    helpSection: 'input',
    matches: (_input, key) => key.tab,
  },
  {
    action: 'nav-back',
    scopes: INPUT,
    key: 'esc',
    description: 'Leave the message input',
    footer: { key: 'esc', label: 'leave input' },
    helpSection: 'input',
    matches: escape,
  },
];

const TASK_KEY_ROWS: readonly KeyBinding[] = [
  {
    action: 'approve',
    scopes: TASK_KEY_SCOPES,
    key: 'a',
    description: 'Approve the gate the task waits on (asks y/n first)',
    footer: { key: 'a', label: 'approve', scopes: LIST_AND_TABS },
    helpSection: 'everywhere',
    matches: char('a'),
  },
  {
    action: 'reply',
    scopes: TASK_KEY_SCOPES,
    key: 'r',
    description: 'Reply to the gate with a one-line answer',
    helpSection: 'everywhere',
    matches: char('r'),
  },
  {
    action: 'reply-editor',
    scopes: TASK_KEY_SCOPES,
    key: 'R',
    description: 'Reply to the gate with a longer answer written in $EDITOR',
    helpSection: 'everywhere',
    matches: char('R'),
  },
  {
    action: 'talk',
    scopes: TASK_KEY_SCOPES,
    key: 't',
    description: 'Send a message to the agent; in the task view, focus the Chat input',
    footer: { key: 't', label: 'talk', scopes: LIST_AND_TABS },
    helpSection: 'everywhere',
    matches: char('t'),
  },
  {
    action: 'new',
    scopes: LIST,
    key: 'n',
    description: 'New task: title, brief, size and start, one step at a time',
    helpSection: 'list',
    matches: char('n'),
  },
  {
    action: 'copy',
    scopes: TASK_KEY_SCOPES,
    key: 'c',
    description: 'Copy the session resume command; on Overview, copy the link',
    footer: { key: 'c', label: 'copy', scopes: ['overview'] },
    helpSection: 'everywhere',
    matches: char('c'),
  },
  {
    action: 'open',
    scopes: TASK_KEY_SCOPES,
    key: 'o',
    description: 'Open the agent session (pause first); on Overview, open the link',
    footer: { key: 'o', label: 'open', scopes: ['overview'] },
    helpSection: 'everywhere',
    matches: char('o'),
  },
  {
    action: 'file',
    scopes: TASK_KEY_SCOPES,
    key: 'f',
    description: 'Open a task file in $EDITOR; press again for the next',
    helpSection: 'everywhere',
    matches: char('f'),
  },
  {
    action: 'pause',
    scopes: TASK_KEY_SCOPES,
    key: 'p',
    description: 'Pause after this turn; start a queued task, or resume a paused one',
    helpSection: 'everywhere',
    matches: char('p'),
  },
  {
    action: 'resume-from',
    scopes: TASK_KEY_SCOPES,
    key: 'b',
    description: 'Resume a paused/blocked/failed task from an earlier stage',
    footer: { key: 'b', label: 'back to stage', scopes: LIST_AND_TABS },
    helpSection: 'everywhere',
    matches: char('b'),
  },
  {
    action: 'stop',
    scopes: TASK_KEY_SCOPES,
    key: 's',
    description: 'Kill the running stage now; the task pauses',
    helpSection: 'everywhere',
    matches: char('s'),
  },
  {
    action: 'cancel-task',
    scopes: TASK_KEY_SCOPES,
    key: 'x',
    description: 'Cancel the task; press twice. Removes worktree, branch and PR',
    helpSection: 'everywhere',
    matches: char('x'),
  },
  {
    action: 'clean',
    scopes: TASK_KEY_SCOPES,
    key: 'W',
    description: 'Remove the task worktree (the branch is kept)',
    helpSection: 'everywhere',
    matches: char('W'),
  },
  {
    action: 'all',
    scopes: LIST,
    key: 'A',
    description: 'Show or hide done and cancelled tasks',
    helpSection: 'list',
    matches: char('A'),
  },
  {
    action: 'toggle-mouse',
    scopes: TASK_KEY_SCOPES,
    key: 'M',
    description: 'Mouse on/off; while on, Option-drag selects text in iTerm2',
    helpSection: 'everywhere',
    matches: char('M'),
  },
  {
    action: 'graph',
    scopes: LIST,
    key: 'g',
    description: 'Show the workflow graph (esc closes it)',
    footer: { key: 'g', label: 'graph' },
    helpSection: 'list',
    matches: char('g'),
  },
  {
    action: 'help',
    scopes: TASK_KEY_SCOPES,
    key: '?',
    description: 'Show this help',
    footer: { key: '?', label: 'help', scopes: LIST_AND_TABS },
    helpSection: 'everywhere',
    matches: char('?'),
  },
  {
    action: 'split-narrow',
    scopes: LIST,
    key: '<',
    description: 'Narrow the task list; drag the border between the panes too',
    footer: { key: '</>/=', label: 'resize' },
    helpSection: 'list',
    matches: char('<'),
  },
  {
    action: 'split-widen',
    scopes: LIST,
    key: '>',
    description: 'Widen the task list',
    helpSection: 'list',
    matches: char('>'),
  },
  {
    action: 'split-reset',
    scopes: LIST,
    key: '=',
    description: 'Restore the default split of the list and the detail',
    helpSection: 'list',
    matches: char('='),
  },
  {
    action: 'quit',
    scopes: TASK_KEY_SCOPES,
    key: 'q',
    description: 'Quit (tasks keep running)',
    helpSection: 'everywhere',
    matches: char('q'),
  },
];

const CONFIRM_ROWS: readonly KeyBinding[] = [
  {
    action: 'confirm-yes',
    scopes: CONFIRM,
    key: 'y',
    description: 'Approve the gate',
    footer: { key: 'y', label: 'approve' },
    helpSection: 'confirm',
    matches: char('y'),
  },
  {
    action: 'confirm-no',
    scopes: CONFIRM,
    key: 'n/esc',
    description: 'Cancel and leave the task unchanged',
    footer: { key: 'n/esc', label: 'cancel' },
    helpSection: 'confirm',
    matches: (input, key) => key.escape || char('n')(input, key),
  },
];

const STAGE_PICK_ROWS: readonly KeyBinding[] = [
  {
    action: 'stage-prev',
    scopes: STAGE_PICK,
    key: 'left/h',
    description: 'Highlight the previous stage',
    footer: { key: 'left/right', label: 'stage' },
    helpSection: 'stage-pick',
    matches: (input, key) => key.leftArrow || char('h')(input, key),
  },
  {
    action: 'stage-next',
    scopes: STAGE_PICK,
    key: 'right/l',
    description: 'Highlight the next stage',
    helpSection: 'stage-pick',
    matches: (input, key) => key.rightArrow || char('l')(input, key),
  },
  {
    action: 'stage-resume',
    scopes: STAGE_PICK,
    key: 'enter',
    description: 'Resume the task from the highlighted stage',
    footer: { key: 'enter', label: 'resume' },
    helpSection: 'stage-pick',
    matches: enter,
  },
  {
    action: 'stage-cancel',
    scopes: STAGE_PICK,
    key: 'esc',
    description: 'Cancel and leave the task unchanged',
    footer: { key: 'esc', label: 'cancel' },
    helpSection: 'stage-pick',
    matches: escape,
  },
];

const NEW_TASK_ROWS: readonly KeyBinding[] = [
  {
    action: 'form-submit-text',
    scopes: FORM_TEXT,
    key: 'enter',
    description: 'Accept the title or the one-line brief and go to the next step',
    footer: { key: 'enter', label: 'next' },
    helpSection: 'new-task',
    matches: enter,
  },
  {
    action: 'form-prev',
    scopes: FORM_CHOICE,
    key: 'left/h',
    description: 'Choose the previous option',
    footer: { key: 'left/right', label: 'choose' },
    helpSection: 'new-task',
    matches: (input, key) => key.leftArrow || char('h')(input, key),
  },
  {
    action: 'form-next',
    scopes: FORM_CHOICE,
    key: 'right/l',
    description: 'Choose the next option',
    helpSection: 'new-task',
    matches: (input, key) => key.rightArrow || char('l')(input, key),
  },
  {
    action: 'form-pick',
    scopes: FORM_CHOICE,
    key: 'enter',
    description: 'Pick the chosen option; at the start step, create the task',
    footer: { key: 'enter', label: 'pick' },
    helpSection: 'new-task',
    matches: enter,
  },
  {
    action: 'form-cancel',
    scopes: [...FORM_TEXT, ...FORM_CHOICE],
    key: 'esc',
    description: 'Cancel the form; no task is created',
    footer: { key: 'esc', label: 'cancel' },
    helpSection: 'new-task',
    matches: escape,
  },
];

const GRAPH_ROWS: readonly KeyBinding[] = [
  {
    action: 'graph-scroll-up',
    scopes: GRAPH,
    key: 'up/k',
    description: 'Scroll the graph up',
    footer: { key: 'up/down', label: 'scroll' },
    helpSection: 'graph',
    matches: up,
  },
  {
    action: 'graph-scroll-down',
    scopes: GRAPH,
    key: 'down/j',
    description: 'Scroll the graph down',
    helpSection: 'graph',
    matches: down,
  },
  {
    action: 'graph-tab',
    scopes: GRAPH,
    key: 'left/right',
    description: 'Switch between the workflow and files tabs',
    footer: { key: 'left/right', label: 'tab' },
    helpSection: 'graph',
    matches: (input, key) => key.leftArrow || key.rightArrow || char('h')(input, key) || char('l')(input, key),
  },
  {
    action: 'graph-close',
    scopes: GRAPH,
    key: 'esc',
    description: 'Close the graph',
    footer: { key: 'esc', label: 'close' },
    helpSection: 'graph',
    matches: escape,
  },
];

const HELP_ROWS: readonly KeyBinding[] = [
  {
    action: 'nav-up',
    scopes: HELP,
    key: 'up/k',
    description: 'Scroll this help up',
    footer: { key: 'up/down', label: 'scroll' },
    helpSection: 'help',
    matches: up,
  },
  { action: 'nav-down', scopes: HELP, key: 'down/j', description: 'Scroll this help down', helpSection: 'help', matches: down },
  {
    action: 'help-close',
    scopes: HELP,
    key: 'any other key',
    description: 'Close this help',
    footer: { key: 'any key', label: 'close' },
    helpSection: 'help',
    matches: (input, key) => !up(input, key) && !down(input, key),
  },
];

/** The single source of truth for keys: the footer, the ? overlay and the dispatcher all read this table. */
export const KEY_BINDINGS: readonly KeyBinding[] = [
  ...LIST_ROWS,
  ...PROMPT_ROWS,
  ...TAB_BAR_ROWS,
  ...INSIDE_TAB_ROWS,
  ...FILES_ROWS,
  ...INPUT_ROWS,
  ...TASK_KEY_ROWS,
  ...CONFIRM_ROWS,
  ...STAGE_PICK_ROWS,
  ...NEW_TASK_ROWS,
  ...GRAPH_ROWS,
  ...HELP_ROWS,
];

/** Bindings active in one scope, in table order. */
export function bindingsInScope(scope: KeyScope): readonly KeyBinding[] {
  return KEY_BINDINGS.filter((binding) => binding.scopes.includes(scope));
}

/** First binding in `scope` whose matcher accepts the key. */
export function resolveKeyAction(input: string, key: Key, scope: KeyScope): KeyAction | undefined {
  return bindingsInScope(scope).find((binding) => binding.matches(input, key))?.action;
}

/** The ? overlay key of the first row bound to `action`, so text that names a key follows the table. */
export function keyText(action: KeyAction): string {
  const binding = KEY_BINDINGS.find((row) => row.action === action);
  if (binding === undefined) throw new Error(`No key is bound to ${action}`);
  return binding.key;
}

/** The footer of a scope: entries of in-scope bindings whose footer applies to the scope, in table order. */
export function footerEntries(scope: KeyScope): readonly FooterEntry[] {
  return bindingsInScope(scope).flatMap((binding) => {
    const { footer } = binding;
    if (footer === undefined) return [];
    return (footer.scopes ?? binding.scopes).includes(scope) ? [footer] : [];
  });
}
