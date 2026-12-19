import type { GraphTab } from './graph-overlay.js';
import type { FeaturePrompt } from './key-feature.js';
import type { NewTaskForm } from './new-task-form.js';
import type { PendingConfirm } from './pending-confirm.js';

/** Which screen App shows under any overlay. */
export type Screen = { kind: 'list' } | { kind: 'view'; taskId: string };

/** What the search input filters: the changed files of the Files tab, the tool calls of the Timing tab, or the task list. */
export type SearchTarget = 'changes' | 'tasks' | 'timing';

/** What App itself keeps on top of the screen: an overlay, a line input, a search, a prompt to approve or to send answers, or the new-task form. */
export type AppMode =
  | { kind: 'browse' }
  /** keyFile: undefined when the gate has none or the prompt opened over the dashboard. It may not exist. */
  | { kind: 'confirm'; pending: PendingConfirm; keyFile: string | undefined; returnTo: Screen }
  | { kind: 'decisions'; taskId: string | undefined; scroll: number }
  | { kind: 'graph'; tab: GraphTab; scroll: number }
  | { kind: 'help'; scroll: number }
  | { kind: 'layout-request' }
  | { kind: 'line'; taskId: string }
  | { kind: 'new-task'; form: NewTaskForm }
  | { kind: 'search'; target: SearchTarget };

/** What is on top of the screen: a feature's open prompt, or else App's own mode. */
export type Mode = AppMode | FeaturePrompt;

export type ModeKind = Mode['kind'];
