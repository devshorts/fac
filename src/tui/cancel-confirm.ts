import type { CancelPreview } from '../engine/engine-contracts.js';
import { keyText } from './key-bindings.js';

/** How long the first cancel press stays armed, in milliseconds. */
export const CANCEL_ARM_MS = 3000;

/** The task the next cancel press cancels. */
export interface ArmedCancel {
  readonly taskId: string;
}

/** "Press x again to cancel T-021 (removes worktree, branch, closes PR #23)"; the parenthetical lists only what exists. */
export function cancelNotice(preview: CancelPreview): string {
  const removed = [preview.worktree ? 'worktree' : undefined, preview.branch ? 'branch' : undefined].filter(
    (part) => part !== undefined,
  );
  const effects = [
    ...(removed.length === 0 ? [] : [`removes ${removed.join(', ')}`]),
    ...(preview.pullRequest === undefined ? [] : [`closes PR #${preview.pullRequest}`]),
  ];
  const suffix = effects.length === 0 ? '' : ` (${effects.join(', ')})`;
  return `Press ${keyText('cancel-task')} again to cancel ${preview.taskId}${suffix}`;
}
