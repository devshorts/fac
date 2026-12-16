import type { GraphTab } from './graph-overlay.js';
import type { LinePurpose, PendingApproval } from './key-actions.js';
import type { NewTaskStep } from './new-task-form.js';

/** Which screen App shows under any overlay. */
export type Screen = { kind: 'list' } | { kind: 'view'; taskId: string };

/** What App is doing on top of the screen: browsing, an overlay, a line input, the task search, the approve prompt, the stage picker or the new-task form. */
export type Mode =
  | StagePickMode
  | { kind: 'browse' }
  /** file: the gate's key file from the loaded workflow, undefined when the gate has none. It may not exist. */
  | { kind: 'confirm'; pending: PendingApproval; file: string | undefined; returnTo: Screen }
  | { kind: 'decisions'; taskId: string | undefined; scroll: number }
  | { kind: 'graph'; tab: GraphTab; scroll: number }
  | { kind: 'help'; scroll: number }
  | { kind: 'line'; purpose: LinePurpose; taskId: string }
  | { kind: 'new-task'; step: NewTaskStep }
  | { kind: 'search' };

/** The "Resume <id> from:" picker; stages is taken when b is pressed so the row never changes under the highlight. */
export interface StagePickMode {
  readonly kind: 'stage-pick';
  readonly taskId: string;
  readonly stages: readonly string[];
  readonly index: number;
}

export type ModeKind = Mode['kind'];
