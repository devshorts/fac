import type { ConfiguredWorkflow } from '../config/schema.js';
import type { TaskView } from '../engine/tasks/view/task-view.js';
import type { TaskState } from '../tasks/task-state.js';
import type { StageTiming } from './stage-timeline.js';

import { loopTarget } from '../config/schema.js';
import { TERMINAL_STATUSES } from '../tasks/task-state.js';
import { awaitedSubject, gateKeyFile, waitingLabel } from './task-labels.js';
import { taskStageStrip } from './task-stages.js';

/** What a task does now and what comes after it. */
export interface CurrentWork {
  /** The runs in progress: the persona, else the stage, and the time of that run alone. */
  readonly running: readonly { readonly name: string; readonly elapsedMs: number }[];
  /** Set when nothing runs. */
  readonly waitsFor: string | undefined;
  /** Of the current stage; undefined when it cannot send the task back. */
  readonly sendBacks: { readonly used: number; readonly max: number } | undefined;
  /** The next stage in workflow order; undefined after the last one and once the task is done, cancelled or split. */
  readonly next: string | undefined;
}

type WorkView = Pick<
  TaskView,
  'driverAlive' | 'ended' | 'needsYou' | 'stageHold' | 'stale' | 'task' | 'waitsFor' | 'waitsForSlot'
>;

export function currentWork({
  view,
  config,
  stages,
}: {
  readonly view: WorkView;
  /** After configForTask. */
  readonly config: ConfiguredWorkflow;
  readonly stages: readonly Pick<StageTiming, 'runs' | 'stage'>[];
}): CurrentWork {
  const running = stages.flatMap(({ stage, runs }) =>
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

function waitsFor(view: WorkView, config: ConfiguredWorkflow): string {
  if (view.stale) {
    return 'a driver: the last one stopped';
  }
  if (view.waitsForSlot) {
    return 'a free slot';
  }
  const { stage, status } = view.task;
  switch (status) {
    case 'awaiting_gate':
      return `you to ${waitingLabel(view, gateKeyFile(config, stage)) ?? 'answer'}`;
    case 'brainstorming':
      return 'you to end the brainstorm';
    case 'awaiting_tasks':
      return awaitedSubject(view) ?? 'its turn to start';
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
    case 'split':
      return `nothing: the task is ${status}`;
  }
}

/** `loops` also counts the failure that blocks a task, which sends nothing back. */
function sendBacks({ loops, stage }: TaskState, { workflow }: ConfiguredWorkflow): CurrentWork['sendBacks'] {
  const current = workflow.stages.find(({ name }) => name === stage);
  const target = current === undefined ? undefined : loopTarget(current);

  return target === undefined
    ? undefined
    : { used: Math.min(loops[stage] ?? 0, target.maxLoops), max: target.maxLoops };
}

function nextStage(task: TaskState, { workflow }: ConfiguredWorkflow): string | undefined {
  const names = taskStageStrip(workflow, task);
  const index = names.indexOf(task.stage);

  if (TERMINAL_STATUSES.has(task.status) || index < 0) {
    return undefined;
  }

  return task.pathHold === undefined ? names[index + 1] : task.stage;
}
