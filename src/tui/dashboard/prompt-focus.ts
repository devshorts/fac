import type { TaskView } from '../../engine/engine-contracts.js';

import { promptRoute } from '../prompt-route.js';

/** Who has the dashboard prompt. lost: a reload took the task off the screen, and typed keys are dropped. */
export type PromptFocus =
  | { readonly kind: 'none' }
  | { readonly kind: 'typing'; readonly taskId: string }
  | { readonly kind: 'lost'; readonly taskId: string };

export const NO_PROMPT: PromptFocus = { kind: 'none' };

export interface PromptSurroundings {
  readonly selectedId: string | undefined;
  /** The tasks before the reload this render shows; undefined when the render shows no reload. */
  readonly beforeReload: readonly TaskView[] | undefined;
  readonly detailShown: boolean;
}

/** NO_PROMPT for no task. */
export function typingInto(taskId: string | undefined): PromptFocus {
  return taskId === undefined ? NO_PROMPT : { kind: 'typing', taskId };
}

/**
 * `focus` itself, unless its task is no longer selected while typing. Then 'lost' when a reload took the task from a
 * prompt that had the keys, else NO_PROMPT.
 */
export function settledPromptFocus(focus: PromptFocus, now: PromptSurroundings): PromptFocus {
  if (focus.kind !== 'typing' || focus.taskId === now.selectedId) {
    return focus;
  }
  const { taskId } = focus;
  const before = now.beforeReload?.find(view => view.task.id === taskId);
  const hadKeys = now.detailShown && before !== undefined && promptRoute(before.task) !== undefined;

  return hadKeys ? { kind: 'lost', taskId } : NO_PROMPT;
}

/** The status-row text once a reload took the task away; `key` releases the keys, undefined when none is bound. */
export function lostPromptNotice(taskId: string, key: string | undefined): string {
  const release = key === undefined ? 'click a task' : `press ${key}`;

  return `${taskId} left the list: ${release} to use the list keys (its draft stays).`;
}
