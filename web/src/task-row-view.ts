import type { TaskView } from '../../src/engine/tasks/view/task-view.js';

import { type TaskStatus, TERMINAL_STATUSES } from '../../src/tasks/task-state.js';
import { brainstormSuffix } from '../../src/views/brainstorm-text.js';
import { taskStats } from '../../src/views/task-stats.js';
import { shortDuration } from './durations.js';

export type Tone = 'cyan' | 'green' | 'muted' | 'red' | 'yellow';

const STATUS_WORDS: Readonly<Record<TaskStatus, string>> = {
  awaiting_gate: 'waiting on you',
  awaiting_tasks: 'waiting on tasks',
  brainstorming: 'brainstorming',
  blocked: 'blocked',
  failed: 'failed',
  running: 'running',
  done: 'done',
  paused: 'paused',
  ready: 'ready',
  cancelled: 'cancelled',
  split: 'split',
};

const STATUS_TONES: Readonly<Record<TaskStatus, Tone>> = {
  awaiting_gate: 'yellow',
  awaiting_tasks: 'muted',
  brainstorming: 'yellow',
  blocked: 'red',
  failed: 'red',
  running: 'cyan',
  done: 'green',
  paused: 'muted',
  ready: 'muted',
  cancelled: 'muted',
  split: 'muted',
};

const SLOT_WAIT_WORDS = 'waiting for a slot';

/** The pill word, e.g. "waiting on you" or "waiting for a slot"; a stale driver appends " (stale)", a coming hold " (brainstorm)". */
export function pillLabel(view: TaskView): string {
  const stale = view.stale ? ' (stale)' : '';

  const word = view.waitsForSlot ? SLOT_WAIT_WORDS : STATUS_WORDS[view.task.status];

  return `${word}${stale}${brainstormSuffix(view.task)}`;
}

export function statusTone(view: TaskView): Tone {
  return view.stale || view.waitsForSlot ? 'muted' : STATUS_TONES[view.task.status];
}

/** Start of the current stage's latest unbroken run of attempts; undefined before it ran. */
function stageStartedAt(view: TaskView): string | undefined {
  const { runs, stage } = view.task;
  let startedAt: string | undefined;

  for (const run of runs.toReversed()) {
    if (run.stage !== stage) {
      break;
    }
    startedAt = run.startedAt;
  }

  return startedAt;
}

/** "In stage": time in the current stage, or a finished task's total wall time; "-" when unknown. */
export function inStageText(view: TaskView, stages: readonly string[], now: Date): string {
  if (TERMINAL_STATUSES.has(view.task.status)) {
    return shortDuration(taskStats(view.task, stages).total.wallMs);
  }
  const startedAt = stageStartedAt(view);

  return startedAt === undefined ? '-' : shortDuration(now.getTime() - Date.parse(startedAt));
}

/** "review 2, build 1", or "-" without loops. */
export function loopsText(view: TaskView): string {
  const loops = Object.entries(view.task.loops).filter(([, count]) => count > 0);

  return loops.length === 0 ? '-' : loops.map(([stage, count]) => `${stage} ${count}`).join(', ');
}
