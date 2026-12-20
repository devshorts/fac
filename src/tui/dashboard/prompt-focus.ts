import type { TaskView } from '../../engine/engine-contracts.js';

import { promptRoute } from '../prompt-route.js';

/** left-list: a reload took the task off the screen. closed: the task is still shown but takes no messages. */
export type LostPromptReason = 'left-list' | 'closed';

/** Why a reload took the keys from a task: a LostPromptReason, or left-gate for the gate's message input. */
type LostKeysReason = LostPromptReason | 'left-gate';

/** Who has the dashboard prompt. lost: a reload took the prompt from its task, and typed keys are dropped. */
export type PromptFocus =
  | { readonly kind: 'none' }
  | { readonly kind: 'typing'; readonly taskId: string }
  | { readonly kind: 'lost'; readonly taskId: string; readonly reason: LostPromptReason };

export const NO_PROMPT: PromptFocus = { kind: 'none' };

export interface PromptSurroundings {
  readonly selected: TaskView | undefined;
  /** The tasks before the reload this render shows; undefined when the render shows no reload. */
  readonly beforeReload: readonly TaskView[] | undefined;
  readonly detailShown: boolean;
}

/** NO_PROMPT for no task. */
export function typingInto(taskId: string | undefined): PromptFocus {
  return taskId === undefined ? NO_PROMPT : { kind: 'typing', taskId };
}

/**
 * `focus` itself while typing into a selected task that takes messages. When a reload took the task, or its messages,
 * from a prompt that had the keys: 'lost'. A task no longer selected otherwise gives NO_PROMPT.
 */
export function settledPromptFocus(focus: PromptFocus, now: PromptSurroundings): PromptFocus {
  if (focus.kind !== 'typing') {
    return focus;
  }
  const { taskId } = focus;
  const before = now.beforeReload?.find(view => view.task.id === taskId);
  const hadKeys = now.detailShown && before !== undefined && promptRoute(before.task) !== undefined;
  if (taskId === now.selected?.task.id) {
    return hadKeys && promptRoute(now.selected.task) === undefined ? { kind: 'lost', taskId, reason: 'closed' } : focus;
  }

  return hadKeys ? { kind: 'lost', taskId, reason: 'left-list' } : NO_PROMPT;
}

const LOST_KEYS_LEADS: Readonly<Record<LostKeysReason, string>> = {
  'left-list': 'left the list',
  closed: 'no longer takes messages',
  'left-gate': 'left the gate',
};

/** The status-row text once a reload took the keys from a task; `key` releases them, undefined when none is bound. */
export function lostPromptNotice(
  lost: { readonly taskId: string; readonly reason: LostKeysReason },
  key: string | undefined
): string {
  const release = key === undefined ? 'click a task' : `press ${key}`;

  return `${lost.taskId} ${LOST_KEYS_LEADS[lost.reason]}: ${release} to use the list keys (its draft stays).`;
}
