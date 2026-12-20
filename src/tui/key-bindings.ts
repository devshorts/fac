import { BRAINSTORM_KEYS } from './brainstorm/brainstorm-keys.js';
import { CONTROL_TAB_KEYS, type ControlTabAction } from './control/control-tab-keys.js';
import { GATE_BOARDS_KEYS } from './gate-boards/gate-boards-keys.js';
import { GATE_TALK_KEYS, GATE_TALK_ROWS } from './gate-talk/gate-talk-keys.js';
import { ANY_OTHER_KEY, type HelpSection, type HelpSectionId, type KeyBinding, sectionRows } from './key-binding.js';
import {
  type ConfirmScope,
  GENERAL_KEY_SCOPES,
  type KeyScope,
  TASK_KEY_SCOPES,
  VIEW_TASK_KEY_SCOPES,
} from './key-scopes.js';
import { LAYOUT_REQUEST_KEYS } from './layout-request/layout-request-keys.js';
import { STAGE_PICKER_KEYS } from './stage-picker/stage-picker-keys.js';
import { GATE_TAB_LABEL } from './task-view/task-view-state.js';

/** The actions no feature module owns yet. */
export type CoreAction =
  | 'accept-split'
  | 'all'
  | 'approve'
  | 'cancel-task'
  | 'clean'
  | 'clear-search'
  | 'confirm-no'
  | 'confirm-yes'
  | 'copy'
  | 'cycle-sort'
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
  | 'form-submit-text'
  | 'form-toggle-brainstorm'
  | 'gate-down'
  | 'gate-leave'
  | 'gate-pick'
  | 'gate-submit'
  | 'gate-text-done'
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
  | 'next-pane'
  | 'open'
  | 'open-view'
  | 'pause'
  | 'prev-card'
  | 'prev-hunk'
  | 'prev-pane'
  | 'queue-bottom'
  | 'queue-down'
  | 'queue-top'
  | 'queue-up'
  | 'quit'
  | 'refresh-changes'
  | 'reply'
  | 'reply-editor'
  | 'search'
  | 'send-file-chat'
  | 'send-message'
  | 'send-prompt'
  | 'show-log'
  | 'show-more'
  | 'show-timing'
  | 'split-narrow'
  | 'split-reset'
  | 'split-widen'
  | 'stop'
  | 'talk'
  | 'toggle-all-folds'
  | 'toggle-edit-mode'
  | 'toggle-fold'
  | 'toggle-folder'
  | 'toggle-internals'
  | 'toggle-mouse'
  | 'toggle-task-graph'
  | 'toggle-tools'
  | 'up';

/** Every feature module. The table and the help sections below place each one's rows and headings. */
export const KEY_FEATURES = {
  brainstorm: BRAINSTORM_KEYS,
  gateBoards: GATE_BOARDS_KEYS,
  gateTalk: GATE_TALK_KEYS,
  layoutRequest: LAYOUT_REQUEST_KEYS,
  stagePicker: STAGE_PICKER_KEYS,
} as const;

type KeyFeatures = typeof KEY_FEATURES;

/** Mapped per feature, because keyof over a union of features keeps only the actions they all have. */
type FeatureAction = { [Name in keyof KeyFeatures]: keyof KeyFeatures[Name]['changesTasks'] }[keyof KeyFeatures];

export type KeyAction = CoreAction | FeatureAction | ControlTabAction;

/** Actions a text input (Chat, the message input at a gate, the Files message input, the prompt of the dashboard and the gate tab, the form's LineInput) handles itself instead of keyActionHandlers. */
export type InputOnlyAction = 'form-submit-text' | 'send-file-chat' | 'send-message' | 'send-prompt';

/**
 * The task view's focus levels: tab bar, inside Overview, inside Brief/Log, Context list, Context reader, Timing list,
 * Files list, Files diff, Files message input, Chat input, the gate's options, the prompt under them.
 */
export type ViewKeyScope =
  | 'context'
  | 'diff'
  | 'files'
  | 'files-input'
  | 'gate-tab'
  | 'gate-tab-prompt'
  | 'input'
  | 'overview'
  | 'reader'
  | 'tabs'
  | 'text'
  | 'timing';

/** Scopes of a text input: a printable key there is text, so it names an action only with ctrl or alt. */
export type TextKeyScope =
  'files-input' | 'gate-input' | 'gate-tab-prompt' | 'gate-talk' | 'input' | 'new-task-text' | 'prompt';

/** What the text typed in each text scope goes into. */
export const TEXT_SCOPE_TARGETS: Readonly<Record<TextKeyScope, string>> = {
  prompt: 'the dashboard prompt',
  'gate-input': 'your own answer',
  'gate-tab-prompt': 'the prompt under the gate questions',
  'gate-talk': 'the message input at a gate',
  'files-input': 'the Files message input',
  input: 'the message input',
  'new-task-text': 'the new-task form',
};

export const HELP_SECTIONS: readonly HelpSection[] = [
  { id: 'list', heading: 'In the task list: navigation' },
  { id: 'queue', heading: 'In the task list: queue' },
  { id: 'task-actions', heading: 'Task actions: in the list and the task view' },
  { id: 'views', heading: 'In the task list: views' },
  { id: 'everywhere', heading: 'In the list and the task view' },
  { id: 'prompt', heading: 'In the task list: prompt' },
  { id: 'gate', heading: `Gate questions: task list and ${GATE_TAB_LABEL} tab` },
  ...KEY_FEATURES.gateTalk.helpSections,
  { id: 'new-task', heading: 'In the new-task form' },
  { id: 'tabs', heading: 'Task view: tab bar' },
  { id: 'inside-tab', heading: 'Task view: inside a tab' },
  { id: 'context', heading: 'Task view: Context' },
  { id: 'files', heading: 'Task view: Files' },
  { id: 'timing', heading: 'Task view: Timing' },
  { id: 'input', heading: 'Task view: Chat input' },
  { id: 'confirm', heading: 'In the approve prompt' },
  ...KEY_FEATURES.stagePicker.helpSections,
  ...CONTROL_TAB_KEYS.helpSections,
  { id: 'graph', heading: 'In the graph' },
  { id: 'decisions', heading: 'In the decisions log' },
  { id: 'help', heading: 'In this help' },
];

/**
 * Shown under the queue keys in the ? overlay; the README repeats it verbatim. Each line stays under 70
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

type CoreBinding = KeyBinding<CoreAction>;

const DASHBOARD: readonly KeyScope[] = ['dashboard'];
const TABS: readonly KeyScope[] = ['tabs'];
const CONFIRM: readonly KeyScope[] = ['confirm'];
const HELP: readonly KeyScope[] = ['help'];
const GRAPH: readonly KeyScope[] = ['graph'];
const DECISIONS: readonly KeyScope[] = ['decisions'];
const INPUT: readonly KeyScope[] = ['input'];
const FILES: readonly KeyScope[] = ['files'];
const TIMING: readonly KeyScope[] = ['timing'];
const DIFF: readonly KeyScope[] = ['diff'];
const FILES_INPUT: readonly KeyScope[] = ['files-input'];
const PROMPT: readonly KeyScope[] = ['prompt'];
const GATE: readonly KeyScope[] = ['gate'];
const GATE_TAB: readonly KeyScope[] = ['gate-tab'];
const GATE_PANELS: readonly KeyScope[] = [...GATE, ...GATE_TAB];
const GATE_TAB_PROMPT: readonly KeyScope[] = ['gate-tab-prompt'];
const GATE_INPUT: readonly KeyScope[] = ['gate-input'];
const DASHBOARD_AND_TABS: readonly KeyScope[] = ['dashboard', 'tabs'];
const FORM_TEXT: readonly KeyScope[] = ['new-task-text'];
/** The scopes inside a view where tab is free. Overview steps through its cards, and Chat expands its tools. */
const PANES: readonly KeyScope[] = ['text', 'context', 'reader', ...TIMING, ...FILES, ...DIFF];

interface ConfirmRowsText {
  readonly scope: ConfirmScope;
  readonly helpSection: HelpSectionId;
  readonly yes: { readonly description: string; readonly label: string };
  readonly no: { readonly description: string };
}

/** The confirm-yes and confirm-no rows of a y/n prompt. */
function confirmRows({ scope, helpSection, yes, no }: ConfirmRowsText): readonly CoreBinding[] {
  return [
    {
      action: 'confirm-yes',
      scopes: [scope],
      keys: ['y'],
      description: yes.description,
      footer: { label: yes.label },
      helpSection,
    },
    {
      action: 'confirm-no',
      scopes: [scope],
      keys: ['n', 'esc'],
      description: no.description,
      footer: { label: 'cancel', count: 2 },
      helpSection,
    },
  ];
}

const DASHBOARD_ROWS: readonly CoreBinding[] = [
  {
    action: 'up',
    scopes: DASHBOARD,
    keys: ['up', 'k'],
    description: 'Select the previous task',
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
    helpSection: 'queue',
  },
  {
    action: 'queue-down',
    scopes: DASHBOARD,
    keys: ['J', 'shift+down', 'alt+down'],
    description: 'Move the queued task down one place',
    helpSection: 'queue',
  },
  {
    action: 'queue-top',
    scopes: DASHBOARD,
    keys: ['T', 'shift+home'],
    description: 'Move the queued task to the top of the queue',
    helpSection: 'queue',
  },
  {
    action: 'queue-bottom',
    scopes: DASHBOARD,
    keys: ['B', 'shift+end'],
    description: 'Move the queued task to the bottom of the queue',
    helpSection: 'queue',
  },
  {
    action: 'cancel-task',
    scopes: TASK_KEY_SCOPES,
    keys: ['x'],
    description: 'Cancel (task view too): press twice; removes worktree, branch and PR',
    helpSection: 'task-actions',
  },
  {
    action: 'focus-prompt',
    scopes: DASHBOARD,
    keys: ['m'],
    description: 'Type a message to the selected task in the detail pane',
    footer: { label: 'message' },
    helpSection: 'list',
  },
  {
    action: 'focus-gate',
    scopes: DASHBOARD,
    keys: ['right', 'l', 'tab'],
    description: 'Answer the gate questions in the detail pane',
    helpSection: 'list',
  },
  {
    action: 'toggle-internals',
    scopes: DASHBOARD,
    keys: ['i'],
    description: 'Show or hide branch, worktree, session and resume in the pane',
    helpSection: 'views',
  },
  {
    action: 'refresh-changes',
    scopes: DASHBOARD,
    keys: ['u'],
    description: 'Count the changed files and lines of the selected task again',
    helpSection: 'views',
  },
];

const PROMPT_ROWS: readonly CoreBinding[] = [
  {
    action: 'send-prompt',
    scopes: PROMPT,
    keys: ['enter'],
    description: 'Send (a stopped task resumes); with no text, open the task',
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
  {
    action: 'leave-prompt',
    scopes: ['prompt-lost'],
    keys: ['esc', 'enter', 'up', 'down', 'left', 'right'],
    description: 'Task left the list, takes no messages or left the gate: use list keys',
    footer: { label: 'use the list keys' },
    helpSection: 'prompt',
  },
  {
    action: 'pause',
    scopes: PROMPT,
    keys: ['ctrl+p'],
    description: 'Resume the task, or pause a running one; the draft stays unsent',
    footer: { label: 'pause', namesPauseEffect: true },
    helpSection: 'prompt',
  },
];

const GATE_ROWS: readonly CoreBinding[] = [
  {
    action: 'gate-up',
    scopes: GATE_PANELS,
    keys: ['up', 'k'],
    description: 'Highlight the previous option, or scroll up',
    helpSection: 'gate',
  },
  {
    action: 'gate-down',
    scopes: GATE_PANELS,
    keys: ['down', 'j'],
    description: 'Highlight the next option, or scroll down',
    helpSection: 'gate',
  },
  {
    action: 'gate-pick',
    scopes: GATE_PANELS,
    keys: ['enter', 'space'],
    description: 'Pick or clear the option; on Other, type your own answer',
    footer: { label: 'pick' },
    helpSection: 'gate',
  },
  {
    action: 'gate-submit',
    scopes: GATE_PANELS,
    keys: ['a'],
    description: 'Send the answers, or approve if none are asked (asks first)',
    footer: { label: 'submit', noQuestionsLabel: 'approve' },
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
  {
    action: 'gate-text-done',
    scopes: GATE_INPUT,
    keys: ['enter', 'esc'],
    description: 'While typing: stop; the text stays',
    footer: { label: 'done', count: 2 },
    helpSection: 'gate',
  },
  ...confirmRows({
    scope: 'gate-confirm',
    helpSection: 'gate',
    yes: { description: 'When asked: send the answers to the gate', label: 'send' },
    no: { description: 'When asked: send nothing; the picks stay' },
  }),
  {
    action: 'focus-prompt',
    scopes: GATE_TAB,
    keys: ['m'],
    description: `In the ${GATE_TAB_LABEL} tab: type a message to the task`,
    helpSection: 'gate',
  },
  {
    action: 'nav-back',
    scopes: GATE_TAB,
    keys: ['esc', 'left', 'h'],
    description: `In the ${GATE_TAB_LABEL} tab: focus the tab bar`,
    footer: { label: 'back to tabs' },
    helpSection: 'gate',
  },
  {
    action: 'send-prompt',
    scopes: GATE_TAB_PROMPT,
    keys: ['enter'],
    description: `In the ${GATE_TAB_LABEL} tab's message: send it`,
    footer: { label: 'send' },
    helpSection: 'gate',
  },
  {
    action: 'nav-back',
    scopes: GATE_TAB_PROMPT,
    keys: ['esc'],
    description: `In the ${GATE_TAB_LABEL} tab's message: leave it; the draft stays`,
    footer: { label: 'leave prompt' },
    helpSection: 'gate',
  },
];

const TAB_BAR_ROWS: readonly CoreBinding[] = [
  {
    action: 'nav-left',
    scopes: TABS,
    keys: ['left', 'h'],
    description: 'Show the previous tab',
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
    helpSection: 'tabs',
  },
  {
    action: 'show-log',
    scopes: VIEW_TASK_KEY_SCOPES,
    keys: ['L'],
    description: 'Show the Log tab at the end of the output',
    helpSection: 'tabs',
  },
  {
    action: 'show-timing',
    scopes: VIEW_TASK_KEY_SCOPES,
    keys: ['Z'],
    description: 'Show the Timing tab, longest tool calls first',
    helpSection: 'tabs',
  },
];

const INSIDE_TAB_ROWS: readonly CoreBinding[] = [
  {
    action: 'next-pane',
    scopes: PANES,
    keys: ['tab'],
    description: 'On a tab with several panes, focus the next pane',
    helpSection: 'inside-tab',
  },
  {
    action: 'prev-pane',
    scopes: [...PANES, ...INPUT],
    keys: ['shift+tab'],
    description: 'On a tab with several panes, focus the previous pane',
    helpSection: 'inside-tab',
  },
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

const CONTEXT_ROWS: readonly CoreBinding[] = [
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

const TIMING_ROWS: readonly CoreBinding[] = [
  {
    action: 'nav-up',
    scopes: TIMING,
    keys: ['up', 'k'],
    description: 'Scroll the tool calls up; at the top, focus the tab bar',
    footer: { label: 'scroll', actions: ['nav-up', 'nav-down'] },
    helpSection: 'timing',
  },
  {
    action: 'nav-down',
    scopes: TIMING,
    keys: ['down', 'j'],
    description: 'Scroll the tool calls down',
    helpSection: 'timing',
  },
  {
    action: 'search',
    scopes: TIMING,
    keys: ['/'],
    description: 'Find tool calls by tool name or input; enter keeps the search',
    footer: { label: 'search' },
    helpSection: 'timing',
  },
  {
    action: 'nav-back',
    scopes: TIMING,
    keys: ['esc'],
    description: 'Clear the search, or focus the tab bar',
    footer: { label: 'back to tabs' },
    helpSection: 'timing',
  },
];

/** m is listed after the rows of both panes it works in, so the Files footer orders esc after it by hand. */
const FILES_ROWS: readonly CoreBinding[] = [
  {
    action: 'nav-up',
    scopes: FILES,
    keys: ['up', 'k'],
    description: 'Select the previous row; at the top, focus the tab bar',
    helpSection: 'files',
  },
  {
    action: 'nav-down',
    scopes: FILES,
    keys: ['down', 'j'],
    description: 'Select the next file or folder',
    helpSection: 'files',
  },
  {
    action: 'nav-right',
    scopes: FILES,
    keys: ['right', 'enter', 'l'],
    description: "Show the selected file's diff; on a folder, expand or enter it",
    footer: { label: 'read diff', count: 1 },
    helpSection: 'files',
  },
  {
    action: 'toggle-folder',
    scopes: FILES,
    keys: ['space'],
    description: 'Collapse or expand the selected folder',
    helpSection: 'files',
  },
  {
    action: 'search',
    scopes: FILES,
    keys: ['/'],
    description: 'Find changed files by path; enter keeps the search',
    helpSection: 'files',
  },
  {
    action: 'nav-back',
    scopes: FILES,
    keys: ['esc'],
    description: 'Clear the search, or focus the tab bar',
    footer: { label: 'back to tabs', order: 1 },
    helpSection: 'files',
  },
  {
    action: 'nav-up',
    scopes: DIFF,
    keys: ['up', 'k'],
    description: 'Scroll the diff up',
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
    helpSection: 'files',
  },
  {
    action: 'refresh-changes',
    scopes: [...FILES, ...DIFF],
    keys: ['u'],
    description: 'Reload the changes from git',
    helpSection: 'files',
  },
  {
    action: 'focus-file-chat',
    scopes: [...FILES, ...DIFF],
    keys: ['m'],
    description: 'Ask the agent about the selected lines',
    footer: { label: 'ask' },
    helpSection: 'files',
  },
  {
    action: 'nav-back',
    scopes: DIFF,
    keys: ['esc'],
    description: 'Return to the changed files',
    footer: { label: 'back to files' },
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

const INPUT_ROWS: readonly CoreBinding[] = [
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

const TASK_KEY_ROWS: readonly KeyBinding<KeyAction>[] = [
  {
    action: 'approve',
    scopes: TASK_KEY_SCOPES,
    keys: ['a'],
    description: 'Approve the gate the task waits on (asks first)',
    footer: { label: 'approve', scopes: DASHBOARD_AND_TABS },
    helpSection: 'task-actions',
  },
  {
    action: 'accept-split',
    scopes: TASK_KEY_SCOPES,
    keys: ['S'],
    description: 'Create the tasks the gate proposes to split into (asks first)',
    helpSection: 'task-actions',
  },
  {
    action: 'reply',
    scopes: TASK_KEY_SCOPES,
    keys: ['r'],
    description: 'Reply to the gate with a one-line answer',
    helpSection: 'task-actions',
  },
  {
    action: 'reply-editor',
    scopes: TASK_KEY_SCOPES,
    keys: ['R'],
    description: 'Reply to the gate with a longer answer written in $EDITOR',
    helpSection: 'task-actions',
  },
  {
    action: 'talk',
    scopes: VIEW_TASK_KEY_SCOPES,
    keys: ['t'],
    description: 'Focus the Chat input to message the agent',
    footer: { label: 'talk', scopes: TABS },
    helpSection: 'tabs',
  },
  {
    action: 'new',
    scopes: DASHBOARD,
    keys: ['n'],
    description: 'New task: type what it should do',
    helpSection: 'queue',
  },
  {
    action: 'copy',
    scopes: TASK_KEY_SCOPES,
    keys: ['c'],
    description: 'Copy the session resume command; in Links, copy the link',
    helpSection: 'task-actions',
  },
  {
    action: 'open',
    scopes: TASK_KEY_SCOPES,
    keys: ['o'],
    description: 'Open the agent session (pause first); in Links, open the link',
    helpSection: 'task-actions',
  },
  {
    action: 'file',
    scopes: TASK_KEY_SCOPES,
    keys: ['f'],
    description: 'Open a task file in $EDITOR; press again for the next',
    helpSection: 'task-actions',
  },
  {
    action: 'pause',
    scopes: TASK_KEY_SCOPES,
    keys: ['p'],
    description: 'Pause after this turn; start a queued task, or resume a stopped one',
    helpSection: 'task-actions',
  },
  ...sectionRows(KEY_FEATURES.stagePicker.bindings, 'task-actions'),
  {
    action: 'stop',
    scopes: TASK_KEY_SCOPES,
    keys: ['s'],
    description: 'Kill the running stage now; the task pauses',
    helpSection: 'task-actions',
  },
  ...sectionRows(KEY_FEATURES.gateBoards.bindings, 'task-actions'),
  {
    action: 'clean',
    scopes: TASK_KEY_SCOPES,
    keys: ['W'],
    description: 'Remove the task worktree (the branch is kept)',
    helpSection: 'task-actions',
  },
  {
    action: 'all',
    scopes: DASHBOARD,
    keys: ['A'],
    description: 'Show or hide done, cancelled and split tasks',
    helpSection: 'views',
  },
  ...sectionRows(KEY_FEATURES.brainstorm.bindings, 'everywhere'),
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
    helpSection: 'views',
  },
  {
    action: 'cycle-sort',
    scopes: DASHBOARD,
    keys: ['O'],
    description: 'Sort the list: default, id, status, title',
    helpSection: 'views',
  },
  {
    action: 'graph',
    scopes: DASHBOARD,
    keys: ['g'],
    description: 'Show the workflow graph',
    helpSection: 'views',
  },
  {
    action: 'toggle-fold',
    scopes: DASHBOARD,
    keys: ['space'],
    description: 'Collapse or expand the tasks under the selected one',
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
    helpSection: 'views',
  },
  {
    action: 'help',
    scopes: GENERAL_KEY_SCOPES,
    keys: ['?'],
    description: 'Show this help',
    footer: { label: 'help', order: 1 },
    helpSection: 'everywhere',
  },
  {
    action: 'toggle-edit-mode',
    scopes: GENERAL_KEY_SCOPES,
    keys: ['V'],
    description: 'Switch text inputs between vim and plain editing (this session)',
    helpSection: 'everywhere',
  },
  ...sectionRows(KEY_FEATURES.layoutRequest.bindings, 'everywhere'),
  {
    action: 'split-narrow',
    scopes: DASHBOARD,
    keys: ['<'],
    description: 'Move the divider up or left; dragging the border works too',
    helpSection: 'views',
  },
  {
    action: 'split-widen',
    scopes: DASHBOARD,
    keys: ['>'],
    description: 'Move the divider down or right',
    helpSection: 'views',
  },
  {
    action: 'split-reset',
    scopes: DASHBOARD,
    keys: ['='],
    description: 'Return the divider to where the layout puts it',
    helpSection: 'views',
  },
  {
    action: 'quit',
    scopes: GENERAL_KEY_SCOPES,
    keys: ['q'],
    description: 'Quit (tasks keep running)',
    helpSection: 'everywhere',
  },
];

const CONFIRM_ROWS: readonly CoreBinding[] = [
  ...confirmRows({
    scope: 'confirm',
    helpSection: 'confirm',
    yes: { description: 'Approve the gate, or create the proposed tasks', label: 'confirm' },
    no: { description: 'Cancel and leave the task unchanged' },
  }),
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

const NEW_TASK_ROWS: readonly CoreBinding[] = [
  {
    action: 'form-submit-text',
    scopes: FORM_TEXT,
    keys: ['enter'],
    description: 'Create the task from the text',
    footer: { label: 'create' },
    helpSection: 'new-task',
  },
  {
    action: 'form-toggle-brainstorm',
    scopes: FORM_TEXT,
    keys: ['ctrl+b'],
    description: 'Start the task in brainstorm mode, or not',
    footer: { label: 'brainstorm first' },
    helpSection: 'new-task',
  },
  {
    action: 'form-cancel',
    scopes: FORM_TEXT,
    keys: ['esc'],
    description: 'Cancel the form; no task is created',
    footer: { label: 'cancel' },
    helpSection: 'new-task',
  },
];

const GRAPH_ROWS: readonly CoreBinding[] = [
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

const DECISIONS_ROWS: readonly CoreBinding[] = [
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

const HELP_ROWS: readonly CoreBinding[] = [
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
export const KEY_BINDINGS: readonly KeyBinding<KeyAction>[] = [
  ...DASHBOARD_ROWS,
  ...PROMPT_ROWS,
  ...GATE_ROWS,
  ...GATE_TALK_ROWS,
  ...TAB_BAR_ROWS,
  ...INSIDE_TAB_ROWS,
  ...CONTEXT_ROWS,
  ...TIMING_ROWS,
  ...FILES_ROWS,
  ...INPUT_ROWS,
  ...TASK_KEY_ROWS,
  ...CONFIRM_ROWS,
  ...sectionRows(KEY_FEATURES.stagePicker.bindings, 'stage-pick'),
  ...NEW_TASK_ROWS,
  ...GRAPH_ROWS,
  ...DECISIONS_ROWS,
  ...HELP_ROWS,
  ...sectionRows(CONTROL_TAB_KEYS.bindings, 'control'),
];
