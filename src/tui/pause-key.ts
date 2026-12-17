import type { TaskView } from '../engine/engine-contracts.js';

import { RESUMABLE_STATUSES } from '../engine/resume-stage.js';
import { TERMINAL_STATUSES } from '../tasks/task-state.js';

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
 * The effect the footer names; undefined without a task or for a finished one. A gate is undefined too, because the
 * approve key needs the room at 80 columns.
 */
export function pauseKeyFooterEffect(view: PausableView | undefined): PauseKeyEffect | undefined {
  if (view === undefined || view.task.status === 'awaiting_gate' || TERMINAL_STATUSES.has(view.task.status)) {
    return undefined;
  }

  return pauseKeyEffect(view);
}
