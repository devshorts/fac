import type { TaskView } from '../../src/engine/task-view.js';
import { TERMINAL_STATUSES, type TaskStatus } from '../../src/tasks/task-state.js';
import { taskStats } from '../../src/views/task-stats.js';
import { shortDuration } from './durations.js';

export type Tone = 'yellow' | 'red' | 'cyan' | 'green' | 'muted';

const STATUS_WORDS: Readonly<Record<TaskStatus, string>> = {
  awaiting_gate: 'waiting on you',
  blocked: 'blocked',
  failed: 'failed',
  running: 'running',
  done: 'done',
  paused: 'paused',
  ready: 'ready',
  cancelled: 'cancelled',
};

const STATUS_TONES: Readonly<Record<TaskStatus, Tone>> = {
  awaiting_gate: 'yellow',
  blocked: 'red',
  failed: 'red',
  running: 'cyan',
  done: 'green',
  paused: 'muted',
  ready: 'muted',
  cancelled: 'muted',
};

/** The pill word, e.g. "waiting on you"; a stale driver appends " (stale)". */
export function pillLabel(view: TaskView): string {
  const word = STATUS_WORDS[view.task.status];
  return view.stale ? `${word} (stale)` : word;
}

export function statusTone(view: TaskView): Tone {
  return view.stale ? 'muted' : STATUS_TONES[view.task.status];
}

/** Start of the current stage's latest unbroken run of attempts; undefined before it ran. */
function stageStartedAt(view: TaskView): string | undefined {
  const { runs, stage } = view.task;
  let startedAt: string | undefined;
  for (const run of runs.toReversed()) {
    if (run.stage !== stage) break;
    startedAt = run.startedAt;
  }
  return startedAt;
}

/** "In stage": time in the current stage, or a done or cancelled task's total wall time; "-" when unknown. */
export function inStageText(view: TaskView, stages: readonly string[], now: Date): string {
  if (TERMINAL_STATUSES.has(view.task.status)) return shortDuration(taskStats(view.task, stages).total.wallMs);
  const startedAt = stageStartedAt(view);
  return startedAt === undefined ? '-' : shortDuration(now.getTime() - Date.parse(startedAt));
}

/** "review 2, build 1", or "-" without loops. */
export function loopsText(view: TaskView): string {
  const loops = Object.entries(view.task.loops).filter(([, count]) => count > 0);
  return loops.length === 0 ? '-' : loops.map(([stage, count]) => `${stage} ${count}`).join(', ');
}

export type StageState = 'done' | 'current' | 'future';

/** Where each stage of the strip stands relative to the task's current stage. */
export function stageStates(stages: readonly string[], view: TaskView): { stage: string; state: StageState }[] {
  const current = view.task.status === 'done' ? stages.length : stages.indexOf(view.task.stage);
  return stages.map((stage, index) => ({
    stage,
    state: index < current ? 'done' : index === current ? 'current' : 'future',
  }));
}
