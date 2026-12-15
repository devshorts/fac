import type { GraphTab } from './graph-overlay.js';
import type { LinePurpose, PendingApproval } from './key-actions.js';

/** Which screen App shows under any overlay. */
export type Screen = { kind: 'list' } | { kind: 'view'; taskId: string };

/** What App is doing on top of the screen: browsing, an overlay, a line input or the approve prompt. */
export type Mode =
  | { kind: 'browse' }
  | { kind: 'help'; scroll: number }
  | { kind: 'graph'; tab: GraphTab; scroll: number }
  | { kind: 'line'; purpose: LinePurpose; taskId: string }
  | { kind: 'confirm'; pending: PendingApproval; returnTo: Screen };

export type ModeKind = Mode['kind'];
