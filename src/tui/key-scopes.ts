/**
 * Where a key applies, and the top-level names keybindings.yml uses.
 * dashboard: the task list. prompt: the quick prompt in the dashboard detail pane. gate: the gate's questions there.
 * prompt-lost: the list after a reload took the task of the prompt off it, took the task's messages, or took the gate
 * from the gate's message input, until a key releases the list keys.
 * gate-tab: the gate's questions in the task view. gate-tab-prompt: the prompt under them.
 * gate-input: your own answer to one. gate-confirm: the "Send <n> of <m> answers for <id>?" prompt.
 * gate-talk: the message input under the gate's questions in the detail pane.
 * confirm: the "Approve <stage> for <id>?" prompt. help: the ? overlay.
 * context: the list of task folder documents in the task view. reader: the document opened from it.
 * timing: the Timing tab's list of tool calls.
 * files: the list of files the task changed. diff: the selected file's diff. files-input: the message input under it.
 * graph: the graph overlay, with its workflow and files tabs.
 * decisions: the decisions overlay, with its task filter.
 * stage-pick: the "Resume <id> from:" stage picker.
 * new-task-text: the new-task form's text input.
 * control: the control tab while its session runs; every other key goes to the session.
 * control-ended: the control tab after its session ended or failed to start.
 */
export const KEY_SCOPES = [
  'dashboard',
  'prompt',
  'prompt-lost',
  'gate',
  'gate-input',
  'gate-confirm',
  'gate-talk',
  'gate-tab',
  'gate-tab-prompt',
  'tabs',
  'overview',
  'text',
  'context',
  'reader',
  'timing',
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
  'control',
  'control-ended',
] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];

/** The scopes of a y/n prompt. */
export type ConfirmScope = Extract<KeyScope, 'confirm' | 'gate-confirm'>;

/** Task view scopes where the one-letter task keys work; not the inputs, where letters are text. */
export const VIEW_TASK_KEY_SCOPES: readonly KeyScope[] = [
  'tabs',
  'overview',
  'text',
  'context',
  'reader',
  'timing',
  'files',
  'diff',
];

/** Every scope where the one-letter task keys work. */
export const TASK_KEY_SCOPES: readonly KeyScope[] = ['dashboard', ...VIEW_TASK_KEY_SCOPES];

/** Every scope where the keys that act on no task work, and the task keys that also work at the gate questions. */
export const GENERAL_KEY_SCOPES: readonly KeyScope[] = [...TASK_KEY_SCOPES, 'gate', 'gate-tab'];
