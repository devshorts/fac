import type { TaskView } from '../engine/task-view.js';
import type { TaskState } from '../tasks/task-state.js';
import type { StageTimeline, StageTimelineInput } from './stage-timeline.js';

import { loopTarget } from '../config/schema.js';
import { TERMINAL_STATUSES } from '../tasks/task-state.js';
import { gateKeyFile, waitingLabel } from './task-labels.js';
import { taskStageStrip } from './task-stages.js';

/** What a task does now and what comes after it. */
export interface CurrentWork {
  /** The runs in progress: the persona, else the stage, and the time of that run alone. */
  readonly running: readonly { readonly name: string; readonly elapsedMs: number }[];
  /** Set when nothing runs. */
  readonly waitsFor: string | undefined;
  /** Of the current stage; undefined when it cannot send the task back. */
  readonly sendBacks: { readonly used: number; readonly max: number } | undefined;
  /** The next stage in workflow order; undefined after the last one and once the task is done or cancelled. */
  readonly next: string | undefined;
}

type WorkConfig = StageTimelineInput['config'];

export function currentWork({
  view,
  config,
  timeline,
}: {
  readonly view: TaskView;
  /** After configForTask. */
  readonly config: WorkConfig;
  readonly timeline: StageTimeline;
}): CurrentWork {
  const running = timeline.stages.flatMap(({ stage, runs }) =>
    runs
      .filter(({ state }) => state === 'running')
      .map(({ persona, durationMs }) => ({ name: persona ?? stage, elapsedMs: durationMs }))
  );

  return {
    running,
    waitsFor: running.length === 0 ? waitsFor(view, config) : undefined,
    sendBacks: sendBacks(view.task, config),
    next: nextStage(view.task, config),
  };
}

function waitsFor(view: TaskView, config: WorkConfig): string {
  if (view.stale) {
    return 'a driver: the last one stopped';
  }
  const { stage, status } = view.task;
  switch (status) {
    case 'awaiting_gate':
      return `you to ${waitingLabel(view, gateKeyFile(config, stage)) ?? 'answer'}`;
    case 'running':
      return 'the next run to start';
    case 'ready':
      return view.driverAlive ? 'the next run to start' : 'its turn to start';
    case 'paused':
      return 'you to resume it';
    case 'blocked':
    case 'failed':
      return 'you to say what to change';
    case 'cancelled':
    case 'done':
      return `nothing: the task is ${status}`;
  }
}

/** `loops` also counts the failure that blocks a task, which sends nothing back. */
function sendBacks({ loops, stage }: TaskState, { workflow }: WorkConfig): CurrentWork['sendBacks'] {
  const current = workflow.stages.find(({ name }) => name === stage);
  const target = current === undefined ? undefined : loopTarget(current);

  return target === undefined
    ? undefined
    : { used: Math.min(loops[stage] ?? 0, target.maxLoops), max: target.maxLoops };
}

function nextStage(task: TaskState, { workflow }: WorkConfig): string | undefined {
  const names = taskStageStrip(workflow, task);
  const index = names.indexOf(task.stage);

  return TERMINAL_STATUSES.has(task.status) || index < 0 ? undefined : names[index + 1];
}
