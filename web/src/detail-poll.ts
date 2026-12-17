import type { TaskDetailResponse } from '../../src/web/web-api-contracts.js';

import { TERMINAL_STATUSES } from '../../src/tasks/task-state.js';

const RUNNING_POLL_MS = 1000;
const WAITING_POLL_MS = 30_000;

/**
 * How often to fetch a task's detail again so that its stage times keep up with the clock: every second while a run is
 * in progress, every 30 seconds while only waiting time grows, and false when no time grows.
 */
export function detailPollMs(detail: TaskDetailResponse | undefined): number | false {
  if (detail === undefined || TERMINAL_STATUSES.has(detail.view.task.status)) {
    return false;
  }

  const runs = detail.timeline.stages.flatMap(stage => stage.runs);
  if (runs.length === 0) {
    return false;
  }

  return runs.some(({ state }) => state === 'running') ? RUNNING_POLL_MS : WAITING_POLL_MS;
}
