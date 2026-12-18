import type { RuntimeEnv } from '../../../env/runtime-env.js';
import type { RunControl } from '../../../runners/runner.js';
import type { RunRecord, TaskState } from '../../../tasks/task-state.js';

import { type RunLimits, runLimitsOf, type Workflow } from '../../../config/schema.js';
import { findStage } from '../../workflow/stage-lookup.js';

const MS_PER_MINUTE = 60_000;
/** claude rejects a budget of 0. */
const MIN_BUDGET_USD = 0.01;

export interface LimitHit {
  /** run: the stage's limits or limits.run. task: limits.task. */
  scope: 'run' | 'task';
  key: 'maxCostUsd' | 'maxMinutes';
  limit: number;
  /** Dollars or minutes; undefined when the runner stopped on its budget but the run's cost is unknown. */
  used: number | undefined;
}

type CostState = Pick<TaskState, 'costLimitBaseUsd' | 'runs'>;

/** What a persona run that has ended cost, against the budget it started with. */
export interface RunSpend {
  stage: string;
  /** RunRecord.costUsd. */
  costUsd: number | undefined;
  /** runBudgetUsd when the run started. */
  budgetUsd: number | undefined;
  /** RunOutcome.budgetReached. */
  budgetReached: boolean;
}

/** Sum of the runs' costs; a run without a cost counts as 0. */
export function taskCostUsd(runs: readonly RunRecord[]): number {
  return runs.reduce((sum, run) => sum + (run.costUsd ?? 0), 0);
}

function allowanceUsedUsd(task: CostState): number {
  return taskCostUsd(task.runs) - (task.costLimitBaseUsd ?? 0);
}

/** Undefined below limits.task, or without it. */
export function taskLimitHit(task: CostState, workflow: Workflow): LimitHit | undefined {
  const limit = workflow.limits?.task?.maxCostUsd;
  const used = allowanceUsedUsd(task);

  return limit === undefined || used < limit ? undefined : { scope: 'task', key: 'maxCostUsd', limit, used };
}

/** limits.task for a run of a workflow stage; undefined for any other run, whose cost is not in task.runs. */
function taskMaxCostUsd(workflow: Workflow, stageName: string): number | undefined {
  return findStage(workflow, stageName) === undefined ? undefined : workflow.limits?.task?.maxCostUsd;
}

/** What one run may spend: its own limit or the rest of the task's, whichever is less; undefined without either. */
export function runBudgetUsd(task: CostState, workflow: Workflow, stageName: string): number | undefined {
  const taskLimit = taskMaxCostUsd(workflow, stageName);
  const rest = taskLimit === undefined ? Infinity : taskLimit - allowanceUsedUsd(task);
  const budget = Math.min(runLimitsOf(workflow, stageName).maxCostUsd ?? Infinity, rest);

  return budget === Infinity ? undefined : Math.max(MIN_BUDGET_USD, budget);
}

/** The cost limit a run that has ended reached, the task's before its own. task.runs holds the run. */
export function costLimitHit(task: CostState, workflow: Workflow, run: RunSpend): LimitHit | undefined {
  const { costUsd, budgetUsd } = run;
  const taskLimit = taskMaxCostUsd(workflow, run.stage);
  const taskHit = taskLimit === undefined ? undefined : taskLimitHit(task, workflow);
  if (taskHit !== undefined) {
    return taskHit;
  }

  const runLimit = runLimitsOf(workflow, run.stage).maxCostUsd;
  if (runLimit !== undefined && (run.budgetReached ? budgetUsd === runLimit : (costUsd ?? 0) >= runLimit)) {
    return { scope: 'run', key: 'maxCostUsd', limit: runLimit, used: costUsd };
  }
  if (!run.budgetReached || taskLimit === undefined) {
    return undefined;
  }
  const used = costUsd === undefined ? undefined : allowanceUsedUsd(task);

  return { scope: 'task', key: 'maxCostUsd', limit: taskLimit, used };
}

/** The task with a full limits.task ahead of it when it has reached that limit; else the same object. */
export function withFreshAllowance(task: TaskState, workflow: Workflow): TaskState {
  return taskLimitHit(task, workflow) === undefined ? task : { ...task, costLimitBaseUsd: taskCostUsd(task.runs) };
}

function usedText({ key, used }: LimitHit): string {
  if (used === undefined) {
    return 'cost of the last run unknown';
  }

  return key === 'maxCostUsd' ? `used $${used.toFixed(2)}` : `used ${used.toFixed(1)} minutes`;
}

/** E.g. `reached the run limit maxMinutes: 60 (used 60.2 minutes)`. */
export function limitText(hit: LimitHit): string {
  const limit = hit.key === 'maxCostUsd' ? `$${hit.limit.toFixed(2)}` : String(hit.limit);

  return `reached the ${hit.scope} limit ${hit.key}: ${limit} (${usedText(hit)})`;
}

/** Task note of a stage that a limit stopped. */
export function limitNote(hit: LimitHit, at: { taskId: string; stage: string }): string {
  const allowance = hit.scope === 'task' ? ' and allows as much again' : '';

  return `${at.stage} ${limitText(hit)}; fac resume ${at.taskId} runs the stage again${allowance}`;
}

/** Ends one run once it has taken maxMinutes; starts when constructed. */
export class RunClock {
  private readonly startedMs: number;
  private used: number | undefined;

  constructor(
    private readonly env: RuntimeEnv,
    private readonly maxMinutes: RunLimits['maxMinutes']
  ) {
    this.startedMs = env.now().getTime();
  }

  /** The source's control, or stop once the time is up. A stop from the source is never counted as a hit. */
  control(source: RunControl): RunControl {
    if (source === 'stop' || this.maxMinutes === undefined) {
      return source;
    }

    const minutes = (this.env.now().getTime() - this.startedMs) / MS_PER_MINUTE;
    if (minutes < this.maxMinutes) {
      return source;
    }
    this.used = minutes;

    return 'stop';
  }

  /** Set once control() has returned stop for the time limit. */
  hit(): LimitHit | undefined {
    if (this.maxMinutes === undefined || this.used === undefined) {
      return undefined;
    }

    return { scope: 'run', key: 'maxMinutes', limit: this.maxMinutes, used: this.used };
  }
}
