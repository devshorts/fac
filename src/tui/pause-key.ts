import type { TaskView } from '../engine/engine-contracts.js';
import type { TaskStatus } from '../tasks/task-state.js';

import { RESUMABLE_STATUSES, TERMINAL_STATUSES } from '../tasks/task-state.js';

const FOOTER_SILENT: ReadonlySet<TaskStatus> = new Set(['awaiting_gate', 'brainstorming']);

/** What the pause key does to a task. */
export type PauseKeyEffect = 'pause' | 'resume' | 'start';

type PausableView = Pick<TaskView, 'driverAlive' | 'stageHold' | 'stale' | 'task' | 'waitsFor'>;

export function pauseKeyEffect(view: PausableView): PauseKeyEffect {
  const { task, driverAlive, waitsFor, stageHold, stale } = view;
  if (task.status === 'ready' && !driverAlive) {
    return 'start';
  }

  const waitIsOver =
    task.status === 'awaiting_tasks' && waitsFor.length === 0 && stageHold === undefined && !driverAlive;

  return RESUMABLE_STATUSES.has(task.status) || stale || waitIsOver ? 'resume' : 'pause';
}

/**
 * The effect the prompt's footer names; undefined without a task, or for one that is finished, waits at a gate or is
 * held for a talk.
 */
export function pauseKeyFooterEffect(view: PausableView | undefined): PauseKeyEffect | undefined {
  if (view === undefined || FOOTER_SILENT.has(view.task.status) || TERMINAL_STATUSES.has(view.task.status)) {
    return undefined;
  }

  return pauseKeyEffect(view);
}
