export type KeyAction =
  | 'all'
  | 'approve'
  | 'cancel-task'
  | 'clean'
  | 'clear-search'
  | 'confirm-no'
  | 'confirm-yes'
  | 'copy'
  | 'decisions'
  | 'decisions-close'
  | 'decisions-down'
  | 'decisions-next'
  | 'decisions-prev'
  | 'decisions-up'
  | 'down'
  | 'file'
  | 'focus-file-chat'
  | 'focus-gate'
  | 'focus-prompt'
  | 'form-cancel'
  | 'form-next'
  | 'form-pick'
  | 'form-prev'
  | 'form-submit-text'
  | 'gate-down'
  | 'gate-leave'
  | 'gate-up'
  | 'graph'
  | 'graph-close'
  | 'graph-scroll-down'
  | 'graph-scroll-up'
  | 'graph-tab'
  | 'help'
  | 'help-close'
  | 'leave-prompt'
  | 'nav-back'
  | 'nav-down'
  | 'nav-left'
  | 'nav-right'
  | 'nav-up'
  | 'new'
  | 'next-card'
  | 'next-hunk'
  | 'open'
  | 'open-view'
  | 'pause'
  | 'prev-card'
  | 'prev-hunk'
  | 'queue-bottom'
  | 'queue-down'
  | 'queue-top'
  | 'queue-up'
  | 'quit'
  | 'refresh-changes'
  | 'reply'
  | 'reply-editor'
  | 'resume-from'
  | 'search'
  | 'send-file-chat'
  | 'send-message'
  | 'send-prompt'
  | 'show-log'
  | 'show-more'
  | 'split-narrow'
  | 'split-reset'
  | 'split-widen'
  | 'stage-cancel'
  | 'stage-next'
  | 'stage-prev'
  | 'stage-resume'
  | 'stop'
  | 'talk'
  | 'toggle-all-folds'
  | 'toggle-fold'
  | 'toggle-internals'
  | 'toggle-mouse'
  | 'toggle-task-graph'
  | 'toggle-tools'
  | 'up';

/** Actions a text input (Chat, the Files message input, the dashboard prompt, the form's LineInput) handles itself instead of keyActionHandlers. */
export type InputOnlyAction = 'form-submit-text' | 'send-file-chat' | 'send-message' | 'send-prompt';

/**
 * The task view's focus levels: tab bar, inside Overview, inside Brief/Log, Context list, Context reader, Files list,
 * Files diff, Files message input, Chat input.
 */
export type ViewKeyScope =
  'context' | 'diff' | 'files' | 'files-input' | 'input' | 'overview' | 'reader' | 'tabs' | 'text';

/**
 * Where a key applies, and the top-level names keybindings.yml uses.
 * dashboard: the task list. prompt: the quick prompt in the dashboard detail pane. gate: the gate's questions there.
 * confirm: the "Approve <stage> for <id>?" prompt. help: the ? overlay.
 * context: the list of task folder documents in the task view. reader: the document opened from it.
 * files: the list of files the task changed. diff: the selected file's diff. files-input: the message input under it.
 * graph: the graph overlay, with its workflow and files tabs.
 * decisions: the decisions overlay, with its task filter.
 * stage-pick: the "Resume <id> from:" stage picker.
 * new-task-text / new-task-choice: the new-task form's typed steps (title, one-line brief)
 * and its pick-one steps (brief, size, start).
 */
export const KEY_SCOPES = [
  'dashboard',
  'prompt',
  'gate',
  'tabs',
  'overview',
  'text',
  'context',
  'reader',
  'files',
  'diff',
  'files-input',
  'input',
  'confirm',
  'help',
  'graph',
  'decisions',
  'stage-pick',
  'new-task-text',
  'new-task-choice',
] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];

/** Scopes of a text input: a printable key there is text, so it names an action only with ctrl or alt. */
export type TextKeyScope = 'files-input' | 'input' | 'new-task-text' | 'prompt';

/** What the text typed in each text scope goes into. */
export const TEXT_SCOPE_TARGETS: Readonly<Record<TextKeyScope, string>> = {
  prompt: 'the dashboard prompt',
  'files-input': 'the Files message input',
  input: 'the message input',
  'new-task-text': 'the new-task form',
};

/** Task view scopes where the one-letter task keys work; not the inputs, where letters are text. */
const VIEW_TASK_KEY_SCOPES: readonly KeyScope[] = ['tabs', 'overview', 'text', 'context', 'reader', 'files', 'diff'];

/** Every scope where the one-letter task keys work. */
export const TASK_KEY_SCOPES: readonly KeyScope[] = ['dashboard', ...VIEW_TASK_KEY_SCOPES];

/** Every scope where the keys that act on no task work. */
const GENERAL_KEY_SCOPES: readonly KeyScope[] = [...TASK_KEY_SCOPES, 'gate'];

/** The ? overlay section of a row. Every row names exactly one, so sections partition the table by construction. */
export type HelpSectionId =
  | 'confirm'
  | 'context'
  | 'decisions'
  | 'everywhere'
  | 'files'
  | 'gate'
  | 'graph'
  | 'help'
  | 'input'
  | 'inside-tab'
  | 'list'
  | 'new-task'
  | 'prompt'
  | 'stage-pick'
  | 'tabs';

export const HELP_SECTIONS: readonly { readonly id: HelpSectionId; readonly heading: string }[] = [
  { id: 'list', heading: 'In the task list' },
  { id: 'prompt', heading: 'In the task list: prompt' },
  { id: 'gate', heading: 'In the task list: gate questions' },
  { id: 'new-task', heading: 'In the new-task form' },
  { id: 'tabs', heading: 'Task view: tab bar' },
  { id: 'inside-tab', heading: 'Task view: inside a tab' },
  { id: 'context', heading: 'Task view: Context' },
  { id: 'files', heading: 'Task view: Files' },
  { id: 'input', heading: 'Task view: Chat input' },
  { id: 'everywhere', heading: 'In the list and the task view' },
  { id: 'confirm', heading: 'In the approve prompt' },
  { id: 'stage-pick', heading: 'In the stage picker' },
  { id: 'graph', heading: 'In the graph' },
  { id: 'decisions', heading: 'In the decisions log' },
  { id: 'help', heading: 'In this help' },
];

/** The keys of a binding that takes every key the other bindings of its scope leave. */
export const ANY_OTHER_KEY = 'any-other-key';

export interface FooterEntry {
  readonly label: string;
  /** Shown instead of `label` while the scope's text input is empty; defaults to `label`. */
  readonly emptyLabel?: string;
  /** Footer scopes; defaults to all of the binding's scopes. */
  readonly scopes?: readonly KeyScope[];
  /** Actions whose keys the entry shows, in order; defaults to the row's own action. */
  readonly actions?: readonly KeyAction[];
  /** Keys shown per action; defaults to 1. */
  readonly count?: number;
  /** Place in the footer, lowest first; 0 by default, and equal places keep table order. */
  readonly order?: number;
  /** Shown only while the selected task can be cancelled. */
  readonly needsCancellableTask?: boolean;
}

export interface KeyBinding {
  readonly action: KeyAction;
  /** Where the binding is active. */
  readonly scopes: readonly KeyScope[];
  /** Default keys as canonical key specs (see key-spec.ts). */
  readonly keys: readonly string[] | typeof ANY_OTHER_KEY;
  /** One line for the ? overlay; under 70 characters so the overlay does not wrap it. */
  readonly description: string;
  /** Present only on rows the footer shows. */
  readonly footer?: FooterEntry;
  readonly helpSection: HelpSectionId;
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

const DASHBOARD: readonly KeyScope[] = ['dashboard'];
const TABS: readonly KeyScope[] = ['tabs'];
const CONFIRM: readonly KeyScope[] = ['confirm'];
const HELP: readonly KeyScope[] = ['help'];
const GRAPH: readonly KeyScope[] = ['graph'];
const DECISIONS: readonly KeyScope[] = ['decisions'];
const STAGE_PICK: readonly KeyScope[] = ['stage-pick'];
const INPUT: readonly KeyScope[] = ['input'];
const FILES: readonly KeyScope[] = ['files'];
const DIFF: readonly KeyScope[] = ['diff'];
const FILES_INPUT: readonly KeyScope[] = ['files-input'];
const PROMPT: readonly KeyScope[] = ['prompt'];
const GATE: readonly KeyScope[] = ['gate'];
const DASHBOARD_AND_TABS: readonly KeyScope[] = ['dashboard', 'tabs'];
const FORM_TEXT: readonly KeyScope[] = ['new-task-text'];
const FORM_CHOICE: readonly KeyScope[] = ['new-task-choice'];

const DASHBOARD_ROWS: readonly KeyBinding[] = [
  {
    action: 'up',
    scopes: DASHBOARD,
    keys: ['up', 'k'],
    description: 'Select the previous task',
    footer: { label: 'move', actions: ['up', 'down'] },
    helpSection: 'list',
  },
  {
    action: 'down',
    scopes: DASHBOARD,
    keys: ['down', 'j'],
    description: 'Select the next task',
    helpSection: 'list',
  },
  {
    action: 'open-view',
    scopes: DASHBOARD,
    keys: ['enter'],
    description: 'Open the selected task in the task view',
    footer: { label: 'open' },
    helpSection: 'list',
  },
  {
    action: 'search',
    scopes: DASHBOARD,
    keys: ['/'],
    description: 'Find tasks by id or title; enter keeps the search',
    footer: { label: 'find' },
    helpSection: 'list',
  },
  {
    action: 'clear-search',
    scopes: DASHBOARD,
    keys: ['esc'],
    description: 'Clear the search and the status message or error',
    helpSection: 'list',
  },
  {
    action: 'queue-up',
    scopes: DASHBOARD,
    keys: ['K', 'shift+up', 'alt+up'],
    description: 'Move the queued task up one place',
    footer: { label: 'reorder', actions: ['queue-down', 'queue-up'] },
    helpSection: 'list',
  },
  {
    action: 'queue-down',
    scopes: DASHBOARD,
    keys: ['J', 'shift+down', 'alt+down'],
    description: 'Move the queued task down one place',
    helpSection: 'list',
  },
  {
    action: 'queue-top',
    scopes: DASHBOARD,
    keys: ['T', 'shift+home'],
    description: 'Move the queued task to the top of the queue',
    helpSection: 'list',
  },
  {
    action: 'queue-bottom',
    scopes: DASHBOARD,
    keys: ['B', 'shift+end'],
    description: 'Move the queued task to the bottom of the queue',
    helpSection: 'list',
  },
  {
    action: 'cancel-task',
    scopes: TASK_KEY_SCOPES,
    keys: ['x'],
    description: 'Cancel (task view too): press twice; removes worktree, branch and PR',
    // A narrow footer is cut from the right, so the first entry is the last one lost.
    footer: { label: 'cancel', scopes: DASHBOARD, order: -1, needsCancellableTask: true },
    helpSection: 'list',
  },
  {
    action: 'focus-prompt',
    scopes: DASHBOARD,
    keys: ['m'],
    description: 'Type a message to the selected task in the detail pane',
    footer: { label: 'say' },
    helpSection: 'list',
  },
  {
    action: 'focus-gate',
    scopes: DASHBOARD,
    keys: ['right', 'l', 'tab'],
    description: 'Focus the gate questions in the detail pane',
    helpSection: 'list',
  },
  {
    action: 'toggle-internals',
    scopes: DASHBOARD,
    keys: ['i'],
    description: 'Show or hide branch, worktree, session and resume in the pane',
    helpSection: 'list',
  },
  {
    action: 'refresh-changes',
    scopes: DASHBOARD,
    keys: ['u'],
    description: 'Count the changed files and lines of the selected task again',
    helpSection: 'list',
  },
];

const PROMPT_ROWS: readonly KeyBinding[] = [
  {
    action: 'send-prompt',
    scopes: PROMPT,
    keys: ['enter'],
    description: 'Send: resume, reply at a gate, or say; with no text, open the task',
    footer: { label: 'send', emptyLabel: 'open' },
    helpSection: 'prompt',
  },
  {
    action: 'up',
    scopes: PROMPT,
    keys: ['up'],
    description: 'Select the previous task',
    footer: { label: 'move', actions: ['up', 'down'] },
    helpSection: 'prompt',
  },
  {
    action: 'down',
    scopes: PROMPT,
    keys: ['down'],
    description: 'Select the next task',
    helpSection: 'prompt',
  },
  {
    action: 'leave-prompt',
    scopes: PROMPT,
    keys: ['esc'],
    description: 'Leave the prompt; the draft stays',
    footer: { label: 'leave prompt' },
    helpSection: 'prompt',
  },
];

const GATE_ROWS: readonly KeyBinding[] = [
  {
    action: 'gate-up',
    scopes: GATE,
    keys: ['up', 'k'],
    description: 'Highlight the previous option, or scroll up',
    footer: { label: 'move', actions: ['gate-up', 'gate-down'] },
    helpSection: 'gate',
  },
  {
    action: 'gate-down',
    scopes: GATE,
    keys: ['down', 'j'],
    description: 'Highlight the next option, or scroll down',
    helpSection: 'gate',
  },
  {
    action: 'gate-leave',
    scopes: GATE,
    keys: ['esc', 'left', 'h'],
    description: 'Return to the task list',
    footer: { label: 'back to list' },
    helpSection: 'gate',
  },
];

const TAB_BAR_ROWS: readonly KeyBinding[] = [
  {
    action: 'nav-left',
    scopes: TABS,
    keys: ['left', 'h'],
    description: 'Show the previous tab',
    footer: { label: 'tab', actions: ['nav-left', 'nav-right'] },
    helpSection: 'tabs',
  },
  {
    action: 'nav-right',
    scopes: TABS,
    keys: ['right', 'l'],
    description: 'Show the next tab',
    helpSection: 'tabs',
  },
  {
    action: 'nav-down',
    scopes: TABS,
    keys: ['down', 'j', 'enter'],
    description: 'Focus the tab; on Chat, focus the message input',
    footer: { label: 'enter tab' },
    helpSection: 'tabs',
  },
  {
    action: 'nav-back',
    scopes: TABS,
    keys: ['esc'],
    description: 'Close the task view and return to the task list',
    footer: { label: 'back' },
    helpSection: 'tabs',
  },
  {
    action: 'show-log',
    scopes: VIEW_TASK_KEY_SCOPES,
    keys: ['L'],
    description: 'Show the Log tab at the end of the output',
    helpSection: 'tabs',
  },
];

const INSIDE_TAB_ROWS: readonly KeyBinding[] = [
  {
    action: 'next-card',
    scopes: ['overview'],
    keys: ['tab'],
    description: 'Overview: next card (Stage times, Sent back reason, Now, Changes)',
    footer: { label: 'card', actions: ['next-card', 'prev-card'] },
    helpSection: 'inside-tab',
  },
  {
    action: 'prev-card',
    scopes: ['overview'],
    keys: ['shift+tab'],
    description: 'Overview: previous card (Brief, Decisions, Links)',
    helpSection: 'inside-tab',
  },
  {
    action: 'nav-up',
    scopes: ['overview'],
    keys: ['up', 'k'],
    description: 'On Overview, scroll the card up or select the previous link',
    footer: { label: 'scroll', actions: ['nav-up', 'nav-down'] },
    helpSection: 'inside-tab',
  },
  {
    action: 'nav-down',
    scopes: ['overview'],
    keys: ['down', 'j'],
    description: 'On Overview, scroll the card down or select the next link',
    helpSection: 'inside-tab',
  },
  {
    action: 'nav-up',
    scopes: ['text'],
    keys: ['up', 'k'],
    description: 'On Brief and Log, scroll up; at the top, focus the tab bar',
    footer: { label: 'scroll', actions: ['nav-up', 'nav-down'] },
    helpSection: 'inside-tab',
  },
  {
    action: 'nav-down',
    scopes: ['text'],
    keys: ['down', 'j'],
    description: 'On Brief and Log, scroll down',
    helpSection: 'inside-tab',
  },
  {
    action: 'nav-back',
    scopes: ['overview', 'text'],
    keys: ['esc'],
    description: 'Focus the tab bar',
    footer: { label: 'back to tabs' },
    helpSection: 'inside-tab',
  },
  {
    action: 'refresh-changes',
    scopes: ['overview'],
    keys: ['u'],
    description: 'On Overview, read the changed files from git again',
    helpSection: 'inside-tab',
  },
];

const CONTEXT_ROWS: readonly KeyBinding[] = [
  {
    action: 'nav-up',
    scopes: ['context'],
    keys: ['up', 'k'],
    description: 'Select the previous task file; at the top, focus the tab bar',
    footer: { label: 'pick file', actions: ['nav-up', 'nav-down'] },
    helpSection: 'context',
  },
  {
    action: 'nav-down',
    scopes: ['context'],
    keys: ['down', 'j'],
    description: 'Select the next task file',
    helpSection: 'context',
  },
  {
    action: 'nav-right',
    scopes: ['context'],
    keys: ['right', 'enter', 'l'],
    description: 'Read the selected task file',
    footer: { label: 'read it', count: 2 },
    helpSection: 'context',
  },
  {
    action: 'nav-back',
    scopes: ['context'],
    keys: ['esc'],
    description: 'Focus the tab bar',
    footer: { label: 'back to tabs' },
    helpSection: 'context',
  },
  {
    action: 'nav-up',
    scopes: ['reader'],
    keys: ['up', 'k'],
    description: 'Scroll the task file up',
    footer: { label: 'scroll', actions: ['nav-up', 'nav-down'] },
    helpSection: 'context',
  },
  {
    action: 'nav-down',
    scopes: ['reader'],
    keys: ['down', 'j'],
    description: 'Scroll the task file down',
    helpSection: 'context',
  },
  {
    action: 'nav-back',
    scopes: ['reader'],
    keys: ['esc'],
    description: 'Return to the task files',
    footer: { label: 'back to context' },
    helpSection: 'context',
  },
];

/** m and u are listed after the rows of both panes they work in, so the footers order them by hand. */
const FILES_ROWS: readonly KeyBinding[] = [
  {
    action: 'nav-up',
    scopes: FILES,
    keys: ['up', 'k'],
    description: 'Select the previous changed file; at the top, focus the tab bar',
    footer: { label: 'pick file', actions: ['nav-up', 'nav-down'] },
    helpSection: 'files',
  },
  {
    action: 'nav-down',
    scopes: FILES,
    keys: ['down', 'j'],
    description: 'Select the next changed file',
    helpSection: 'files',
  },
  {
    action: 'nav-right',
    scopes: FILES,
    keys: ['right', 'enter', 'l'],
    description: "Show the selected file's diff",
    footer: { label: 'read diff', count: 2 },
    helpSection: 'files',
  },
  {
    action: 'nav-back',
    scopes: FILES,
    keys: ['esc'],
    description: 'Focus the tab bar',
    footer: { label: 'back to tabs', order: 3 },
    helpSection: 'files',
  },
  {
    action: 'nav-up',
    scopes: DIFF,
    keys: ['up', 'k'],
    description: 'Scroll the diff up',
    footer: { label: 'scroll', actions: ['nav-up', 'nav-down'] },
    helpSection: 'files',
  },
  { action: 'nav-down', scopes: DIFF, keys: ['down', 'j'], description: 'Scroll the diff down', helpSection: 'files' },
  {
    action: 'prev-hunk',
    scopes: DIFF,
    keys: ['['],
    description: 'Select the previous hunk',
    footer: { label: 'hunk', actions: ['prev-hunk', 'next-hunk'] },
    helpSection: 'files',
  },
  { action: 'next-hunk', scopes: DIFF, keys: [']'], description: 'Select the next hunk', helpSection: 'files' },
  {
    action: 'show-more',
    scopes: DIFF,
    keys: ['e'],
    description: 'Show more lines of a long diff',
    footer: { label: 'show more' },
    helpSection: 'files',
  },
  {
    action: 'refresh-changes',
    scopes: [...FILES, ...DIFF],
    keys: ['u'],
    description: 'Reload the changes from git',
    footer: { label: 'refresh', scopes: FILES, order: 2 },
    helpSection: 'files',
  },
  {
    action: 'focus-file-chat',
    scopes: [...FILES, ...DIFF],
    keys: ['m'],
    description: 'Ask the agent about the selected lines',
    footer: { label: 'ask', order: 1 },
    helpSection: 'files',
  },
  {
    action: 'nav-back',
    scopes: DIFF,
    keys: ['esc'],
    description: 'Return to the changed files',
    footer: { label: 'back to files', order: 3 },
    helpSection: 'files',
  },
  {
    action: 'send-file-chat',
    scopes: FILES_INPUT,
    keys: ['enter'],
    description: 'Send the message with the file and lines attached',
    footer: { label: 'send' },
    helpSection: 'files',
  },
  {
    action: 'nav-back',
    scopes: FILES_INPUT,
    keys: ['esc'],
    description: 'Close the message input; the draft stays',
    footer: { label: 'leave input' },
    helpSection: 'files',
  },
];

const INPUT_ROWS: readonly KeyBinding[] = [
  {
    action: 'send-message',
    scopes: INPUT,
    keys: ['enter'],
    description: 'Send the message to the agent, like fac say',
    footer: { label: 'send' },
    helpSection: 'input',
  },
  {
    action: 'nav-up',
    scopes: INPUT,
    keys: ['up'],
    description: 'Scroll the chat history up',
    footer: { label: 'scroll', actions: ['nav-up', 'nav-down'] },
    helpSection: 'input',
  },
  {
    action: 'nav-down',
    scopes: INPUT,
    keys: ['down'],
    description: 'Scroll the chat history down',
    helpSection: 'input',
  },
  {
    action: 'toggle-tools',
    scopes: ['tabs', 'input'],
    keys: ['tab'],
    description: 'Expand or collapse folded tool runs in Chat',
    footer: { label: 'expand tools', scopes: INPUT },
    helpSection: 'input',
  },
  {
    action: 'nav-back',
    scopes: INPUT,
    keys: ['esc'],
    description: 'Leave the message input',
    footer: { label: 'leave input' },
    helpSection: 'input',
  },
];

const TASK_KEY_ROWS: readonly KeyBinding[] = [
  {
    action: 'approve',
    scopes: TASK_KEY_SCOPES,
    keys: ['a'],
    description: 'Approve the gate the task waits on (asks first)',
    footer: { label: 'approve', scopes: DASHBOARD_AND_TABS },
    helpSection: 'everywhere',
  },
  {
    action: 'reply',
    scopes: TASK_KEY_SCOPES,
    keys: ['r'],
    description: 'Reply to the gate with a one-line answer',
    helpSection: 'everywhere',
  },
  {
    action: 'reply-editor',
    scopes: TASK_KEY_SCOPES,
    keys: ['R'],
    description: 'Reply to the gate with a longer answer written in $EDITOR',
    helpSection: 'everywhere',
  },
  {
    action: 'talk',
    scopes: TASK_KEY_SCOPES,
    keys: ['t'],
    description: 'Send a message to the agent; in the task view, focus the Chat input',
    footer: { label: 'talk', scopes: DASHBOARD_AND_TABS },
    helpSection: 'everywhere',
  },
  {
    action: 'new',
    scopes: DASHBOARD,
    keys: ['n'],
    description: 'New task: title, brief, size and start, one step at a time',
    helpSection: 'list',
  },
  {
    action: 'copy',
    scopes: TASK_KEY_SCOPES,
    keys: ['c'],
    description: 'Copy the session resume command; in Links, copy the link',
    footer: { label: 'copy', scopes: ['overview'] },
    helpSection: 'everywhere',
  },
  {
    action: 'open',
    scopes: TASK_KEY_SCOPES,
    keys: ['o'],
    description: 'Open the agent session (pause first); in Links, open the link',
    footer: { label: 'open', scopes: ['overview'] },
    helpSection: 'everywhere',
  },
  {
    action: 'file',
    scopes: TASK_KEY_SCOPES,
    keys: ['f'],
    description: 'Open a task file in $EDITOR; press again for the next',
    helpSection: 'everywhere',
  },
  {
    action: 'pause',
    scopes: TASK_KEY_SCOPES,
    keys: ['p'],
    description: 'Pause after this turn; start a queued task, or resume a paused one',
    helpSection: 'everywhere',
  },
  {
    action: 'resume-from',
    scopes: TASK_KEY_SCOPES,
    keys: ['b'],
    description: 'Resume a paused/blocked/failed task from an earlier stage',
    footer: { label: 'back to stage', scopes: DASHBOARD_AND_TABS },
    helpSection: 'everywhere',
  },
  {
    action: 'stop',
    scopes: TASK_KEY_SCOPES,
    keys: ['s'],
    description: 'Kill the running stage now; the task pauses',
    helpSection: 'everywhere',
  },
  {
    action: 'clean',
    scopes: TASK_KEY_SCOPES,
    keys: ['W'],
    description: 'Remove the task worktree (the branch is kept)',
    helpSection: 'everywhere',
  },
  {
    action: 'all',
    scopes: DASHBOARD,
    keys: ['A'],
    description: 'Show or hide done and cancelled tasks',
    helpSection: 'list',
  },
  {
    action: 'toggle-mouse',
    scopes: GENERAL_KEY_SCOPES,
    keys: ['M'],
    description: 'Mouse on/off; while on, Option-drag selects text in iTerm2',
    helpSection: 'everywhere',
  },
  {
    action: 'toggle-task-graph',
    scopes: DASHBOARD,
    keys: ['v'],
    description: 'Show the tasks as a dependency graph, or as a flat list again',
    footer: { label: 'task graph', order: 1 },
    helpSection: 'list',
  },
  {
    action: 'graph',
    scopes: DASHBOARD,
    keys: ['g'],
    description: 'Show the workflow graph',
    footer: { label: 'graph', order: 1 },
    helpSection: 'list',
  },
  {
    action: 'toggle-fold',
    scopes: DASHBOARD,
    keys: ['space'],
    description: 'Collapse or expand the tasks that wait only for the selected one',
    footer: { label: 'fold', actions: ['toggle-fold', 'toggle-all-folds'], order: 1 },
    helpSection: 'list',
  },
  {
    action: 'toggle-all-folds',
    scopes: DASHBOARD,
    keys: ['z'],
    description: 'Collapse or expand every task in the graph',
    helpSection: 'list',
  },
  {
    action: 'decisions',
    scopes: DASHBOARD,
    keys: ['D'],
    description: 'Show the decisions on every task, newest first',
    helpSection: 'list',
  },
  {
    action: 'help',
    scopes: GENERAL_KEY_SCOPES,
    keys: ['?'],
    description: 'Show this help',
    footer: { label: 'help', scopes: [...DASHBOARD_AND_TABS, ...GATE] },
    helpSection: 'everywhere',
  },
  {
    action: 'split-narrow',
    scopes: DASHBOARD,
    keys: ['<'],
    description: 'Move the divider up for a shorter list; dragging the border works too',
    footer: { label: 'list height', actions: ['split-narrow', 'split-widen', 'split-reset'], order: 1 },
    helpSection: 'list',
  },
  {
    action: 'split-widen',
    scopes: DASHBOARD,
    keys: ['>'],
    description: 'Move the divider down for a longer list',
    helpSection: 'list',
  },
  {
    action: 'split-reset',
    scopes: DASHBOARD,
    keys: ['='],
    description: 'Restore the default split of the list and the detail',
    helpSection: 'list',
  },
  {
    action: 'quit',
    scopes: GENERAL_KEY_SCOPES,
    keys: ['q'],
    description: 'Quit (tasks keep running)',
    helpSection: 'everywhere',
  },
];

const CONFIRM_ROWS: readonly KeyBinding[] = [
  {
    action: 'confirm-yes',
    scopes: CONFIRM,
    keys: ['y'],
    description: 'Approve the gate',
    footer: { label: 'approve' },
    helpSection: 'confirm',
  },
  {
    action: 'confirm-no',
    scopes: CONFIRM,
    keys: ['n', 'esc'],
    description: 'Cancel and leave the task unchanged',
    footer: { label: 'cancel', count: 2 },
    helpSection: 'confirm',
  },
  {
    action: 'nav-up',
    scopes: CONFIRM,
    keys: ['up', 'k'],
    description: 'Scroll the file up',
    footer: { label: 'scroll', actions: ['nav-up', 'nav-down'] },
    helpSection: 'confirm',
  },
  {
    action: 'nav-down',
    scopes: CONFIRM,
    keys: ['down', 'j'],
    description: 'Scroll the file down',
    helpSection: 'confirm',
  },
];

const STAGE_PICK_ROWS: readonly KeyBinding[] = [
  {
    action: 'stage-prev',
    scopes: STAGE_PICK,
    keys: ['left', 'h'],
    description: 'Highlight the previous stage',
    footer: { label: 'stage', actions: ['stage-prev', 'stage-next'] },
    helpSection: 'stage-pick',
  },
  {
    action: 'stage-next',
    scopes: STAGE_PICK,
    keys: ['right', 'l'],
    description: 'Highlight the next stage',
    helpSection: 'stage-pick',
  },
  {
    action: 'stage-resume',
    scopes: STAGE_PICK,
    keys: ['enter'],
    description: 'Resume the task from the highlighted stage',
    footer: { label: 'resume' },
    helpSection: 'stage-pick',
  },
  {
    action: 'stage-cancel',
    scopes: STAGE_PICK,
    keys: ['esc'],
    description: 'Cancel and leave the task unchanged',
    footer: { label: 'cancel' },
    helpSection: 'stage-pick',
  },
];

const NEW_TASK_ROWS: readonly KeyBinding[] = [
  {
    action: 'form-submit-text',
    scopes: FORM_TEXT,
    keys: ['enter'],
    description: 'Accept the title or the one-line brief and go to the next step',
    footer: { label: 'next' },
    helpSection: 'new-task',
  },
  {
    action: 'form-prev',
    scopes: FORM_CHOICE,
    keys: ['left', 'h'],
    description: 'Choose the previous option',
    footer: { label: 'choose', actions: ['form-prev', 'form-next'] },
    helpSection: 'new-task',
  },
  {
    action: 'form-next',
    scopes: FORM_CHOICE,
    keys: ['right', 'l'],
    description: 'Choose the next option',
    helpSection: 'new-task',
  },
  {
    action: 'form-pick',
    scopes: FORM_CHOICE,
    keys: ['enter'],
    description: 'Pick the chosen option; at the start step, create the task',
    footer: { label: 'pick' },
    helpSection: 'new-task',
  },
  {
    action: 'form-cancel',
    scopes: [...FORM_TEXT, ...FORM_CHOICE],
    keys: ['esc'],
    description: 'Cancel the form; no task is created',
    footer: { label: 'cancel' },
    helpSection: 'new-task',
  },
];

const GRAPH_ROWS: readonly KeyBinding[] = [
  {
    action: 'graph-scroll-up',
    scopes: GRAPH,
    keys: ['up', 'k'],
    description: 'Scroll the graph up',
    footer: { label: 'scroll', actions: ['graph-scroll-up', 'graph-scroll-down'] },
    helpSection: 'graph',
  },
  {
    action: 'graph-scroll-down',
    scopes: GRAPH,
    keys: ['down', 'j'],
    description: 'Scroll the graph down',
    helpSection: 'graph',
  },
  {
    action: 'graph-tab',
    scopes: GRAPH,
    keys: ['left', 'right', 'h', 'l'],
    description: 'Switch between the workflow and files tabs',
    footer: { label: 'tab', count: 2 },
    helpSection: 'graph',
  },
  {
    action: 'graph-close',
    scopes: GRAPH,
    keys: ['esc'],
    description: 'Close the graph',
    footer: { label: 'close' },
    helpSection: 'graph',
  },
];

const DECISIONS_ROWS: readonly KeyBinding[] = [
  {
    action: 'decisions-up',
    scopes: DECISIONS,
    keys: ['up', 'k'],
    description: 'Scroll the decisions up',
    footer: { label: 'scroll', actions: ['decisions-up', 'decisions-down'] },
    helpSection: 'decisions',
  },
  {
    action: 'decisions-down',
    scopes: DECISIONS,
    keys: ['down', 'j'],
    description: 'Scroll the decisions down',
    helpSection: 'decisions',
  },
  {
    action: 'decisions-prev',
    scopes: DECISIONS,
    keys: ['left', 'h'],
    description: "Show the previous task's decisions; before the first, all tasks",
    footer: { label: 'task', actions: ['decisions-prev', 'decisions-next'] },
    helpSection: 'decisions',
  },
  {
    action: 'decisions-next',
    scopes: DECISIONS,
    keys: ['right', 'l'],
    description: "Show the next task's decisions; after the last, all tasks",
    helpSection: 'decisions',
  },
  {
    action: 'decisions-close',
    scopes: DECISIONS,
    keys: ['esc'],
    description: 'Close the decisions',
    footer: { label: 'close' },
    helpSection: 'decisions',
  },
];

const HELP_ROWS: readonly KeyBinding[] = [
  {
    action: 'nav-up',
    scopes: HELP,
    keys: ['up', 'k'],
    description: 'Scroll this help up',
    footer: { label: 'scroll', actions: ['nav-up', 'nav-down'] },
    helpSection: 'help',
  },
  { action: 'nav-down', scopes: HELP, keys: ['down', 'j'], description: 'Scroll this help down', helpSection: 'help' },
  {
    action: 'help-close',
    scopes: HELP,
    keys: ANY_OTHER_KEY,
    description: 'Close this help',
    footer: { label: 'close' },
    helpSection: 'help',
  },
];

/** The default keys and the only list of actions; KeyBindingSet merges the user's keys over this table. */
export const KEY_BINDINGS: readonly KeyBinding[] = [
  ...DASHBOARD_ROWS,
  ...PROMPT_ROWS,
  ...GATE_ROWS,
  ...TAB_BAR_ROWS,
  ...INSIDE_TAB_ROWS,
  ...CONTEXT_ROWS,
  ...FILES_ROWS,
  ...INPUT_ROWS,
  ...TASK_KEY_ROWS,
  ...CONFIRM_ROWS,
  ...STAGE_PICK_ROWS,
  ...NEW_TASK_ROWS,
  ...GRAPH_ROWS,
  ...DECISIONS_ROWS,
  ...HELP_ROWS,
];
