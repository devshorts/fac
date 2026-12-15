import type { GraphTab } from './graph-overlay.js';
import type { LinePurpose, PendingApproval } from './key-actions.js';
import type { NewTaskStep } from './new-task-form.js';

/** Which screen App shows under any overlay. */
export type Screen = { kind: 'list' } | { kind: 'view'; taskId: string };

/** What App is doing on top of the screen: browsing, an overlay, a line input, the approve prompt, the stage picker or the new-task form. */
export type Mode =
  | { kind: 'browse' }
  | { kind: 'help'; scroll: number }
  | { kind: 'graph'; tab: GraphTab; scroll: number }
  | { kind: 'line'; purpose: LinePurpose; taskId: string }
  | { kind: 'confirm'; pending: PendingApproval; returnTo: Screen }
  | StagePickMode
  | { kind: 'new-task'; step: NewTaskStep };

/** The "Resume <id> from:" picker; stages is taken when b is pressed so the row never changes under the highlight. */
export interface StagePickMode {
  readonly kind: 'stage-pick';
  readonly taskId: string;
  readonly stages: readonly string[];
  readonly index: number;
}

export type ModeKind = Mode['kind'];
