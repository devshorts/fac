import type { GraphTab } from './graph-overlay.js';
import type { LinePurpose, PendingApproval } from './key-actions.js';
import type { FeaturePrompt } from './key-feature.js';
import type { NewTaskStep } from './new-task-form.js';

/** Which screen App shows under any overlay. */
export type Screen = { kind: 'list' } | { kind: 'view'; taskId: string };

/** What App itself keeps on top of the screen: an overlay, a line input, the task search, the approve prompt or the new-task form. */
export type AppMode =
  | { kind: 'browse' }
  /** keyFile: undefined when the gate has none. It may not exist. */
  | { kind: 'confirm'; pending: PendingApproval; keyFile: string | undefined; returnTo: Screen }
  | { kind: 'decisions'; taskId: string | undefined; scroll: number }
  | { kind: 'graph'; tab: GraphTab; scroll: number }
  | { kind: 'help'; scroll: number }
  | { kind: 'line'; purpose: LinePurpose; taskId: string }
  | { kind: 'new-task'; step: NewTaskStep }
  | { kind: 'search' };

/** What is on top of the screen: a feature's open prompt, or else App's own mode. */
export type Mode = AppMode | FeaturePrompt;

export type ModeKind = Mode['kind'];
