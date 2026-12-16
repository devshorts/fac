import type { InboxEvent } from '../tasks/task-state.js';
import type { TimedRun } from './timed-runs.js';

export interface Visits {
  /** Send-backs per stage that failed. */
  readonly sendBacks: ReadonlyMap<string, number>;
  /** Ids of the runs in visits that a send-back started. */
  readonly afterSendBack: ReadonlySet<string>;
}

export interface TaskVisitsInput {
  /** The names of the workflow's stages, in order. */
  readonly order: readonly string[];
  /** The stage the task stands at. */
  readonly stage: string;
  /** Read only for `resume` events with `from`. */
  readonly events: readonly InboxEvent[];
}

/** One stop of the task on its way through the workflow: a run, or at the end the stage it stands at. */
interface Step {
  readonly stage: string;
  readonly startMs: number;
  readonly runId: string | undefined;
}

function taskSteps(runs: readonly TimedRun[], stage: string): Step[] {
  const ran = runs.map(({ run, startMs }) => ({ stage: run.stage, startMs, runId: run.runId }));

  return [...ran, { stage, startMs: Number.POSITIVE_INFINITY, runId: undefined }];
}

/** Says whether a move between two steps is a stage sending the task back, not a person resuming it from an earlier one. */
function sendBackTest({ order, events }: TaskVisitsInput): (from: Step, to: Step) => boolean {
  const reentries = events.flatMap(event =>
    event.type === 'resume' && event.from !== undefined ? [Date.parse(event.at)] : []
  );

  return (from, to) =>
    order.includes(to.stage) &&
    order.indexOf(to.stage) < order.indexOf(from.stage) &&
    !reentries.some(at => at > from.startMs && at <= to.startMs);
}

export function taskVisits(runs: readonly TimedRun[], input: TaskVisitsInput): Visits {
  const isSendBack = sendBackTest(input);
  const sendBacks = new Map<string, number>();
  const afterSendBack = new Set<string>();
  let previous: Step | undefined;
  let sentBack = false;

  for (const step of taskSteps(runs, input.stage)) {
    if (previous !== undefined && previous.stage !== step.stage) {
      sentBack = isSendBack(previous, step);
      if (sentBack) {
        sendBacks.set(previous.stage, (sendBacks.get(previous.stage) ?? 0) + 1);
      }
    }
    if (sentBack && step.runId !== undefined) {
      afterSendBack.add(step.runId);
    }
    previous = step;
  }

  return { sendBacks, afterSendBack };
}
