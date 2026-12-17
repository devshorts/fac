import type { TaskState, TaskStatus } from '../tasks/task-state.js';

import { conflictWaitAt, type Workflow } from '../config/schema.js';
import { tasksById, waitsFor } from './task-queue.js';

/** Why a task may not enter its stage now; a stage holds tasks only with waitForConflicts. */
export interface StageHold {
  readonly taskId: string;
  /** conflict: that task has an open conflict. turn: it runs the stage or goes before this task. */
  readonly reason: 'conflict' | 'turn';
}

export interface StageHoldsInput {
  /** Every readable task, in id order. */
  readonly tasks: readonly TaskState[];
  readonly workflowOf: (task: Pick<TaskState, 'kind'>) => Workflow;
  readonly isDriverAlive: (taskId: string) => boolean;
  readonly now: Date;
}

/** A conflicted task in any other status waits for a person or has ended, so it holds nobody. */
const HOLDING_STATUSES: ReadonlySet<TaskStatus> = new Set(['ready', 'running', 'awaiting_gate', 'awaiting_tasks']);

/** Open conflicts first, oldest first; a tie keeps its order, so id order stays. */
function compareConflicts(a: TaskState, b: TaskState): number {
  const [first, second] = [a.openConflict?.since, b.openConflict?.since];
  if (first === second) {
    return 0;
  }
  if (first === undefined || second === undefined) {
    return first === undefined ? 1 : -1;
  }

  return Date.parse(first) - Date.parse(second);
}

/**
 * Which task keeps which other one out of a stage with waitForConflicts, from the state of every task. Every limit is
 * the maxMinutes of that stage.
 */
export class StageHolds {
  private readonly byId: ReadonlyMap<string, TaskState>;
  /** Every task in the order they may enter a stage. */
  private readonly inTurn: readonly TaskState[];

  constructor(private readonly input: StageHoldsInput) {
    this.byId = tasksById(input.tasks);
    this.inTurn = input.tasks.toSorted(compareConflicts);
  }

  /** The one place that builds StageHolds from the store, so a new input changes it only. */
  static forStore(input: {
    tasks: readonly TaskState[];
    store: { isDriverAlive(taskId: string): boolean };
    workflowOf: StageHoldsInput['workflowOf'];
    env: { now(): Date };
  }): StageHolds {
    const { tasks, store, workflowOf, env } = input;

    return new StageHolds({ tasks, workflowOf, isDriverAlive: id => store.isDriverAlive(id), now: env.now() });
  }

  /** Undefined when the task's current stage has no waitForConflicts or nothing holds it. */
  holdOf(task: TaskState): StageHold | undefined {
    const maxMinutes = this.maxMinutesAt(task);
    if (maxMinutes === undefined) {
      return undefined;
    }

    const conflict = this.conflictHolding(task, maxMinutes);
    if (conflict !== undefined) {
      return { taskId: conflict.id, reason: 'conflict' };
    }
    const before = this.occupant(task, maxMinutes) ?? this.nextInTurn(task);

    return before === undefined ? undefined : { taskId: before.id, reason: 'turn' };
  }

  /** The task whose conflict this one no longer waits for, because heldSince is maxMinutes or more ago. */
  overdueConflictOf(task: TaskState): string | undefined {
    const maxMinutes = this.maxMinutesAt(task);

    return maxMinutes !== undefined && this.isOverdue(task, maxMinutes) ? this.olderConflict(task)?.id : undefined;
  }

  private ahead(task: TaskState): readonly TaskState[] {
    const position = this.inTurn.findIndex(other => other.id === task.id);

    return position < 0 ? [] : this.inTurn.slice(0, position);
  }

  private conflictHolding(task: TaskState, maxMinutes: number): TaskState | undefined {
    return this.isOverdue(task, maxMinutes) ? undefined : this.olderConflict(task);
  }

  private hasOpenDependency(task: TaskState): boolean {
    return waitsFor(task, this.byId).length > 0;
  }

  private isOverdue({ heldSince }: TaskState, maxMinutes: number): boolean {
    return heldSince !== undefined && this.isPast(heldSince, maxMinutes);
  }

  /** Whether `since` is `minutes` or more ago. */
  private isPast(since: string, minutes: number): boolean {
    return this.input.now.getTime() - Date.parse(since) >= minutes * 60_000;
  }

  private maxMinutesAt(task: TaskState): number | undefined {
    return conflictWaitAt(this.input.workflowOf(task), task.stage)?.maxMinutes;
  }

  /** The first task that waits at the same stage, goes before this one and is free of conflicts itself. */
  private nextInTurn(task: TaskState): TaskState | undefined {
    return this.ahead(task).find(other => {
      if (other.status !== 'awaiting_tasks' || other.stage !== task.stage || this.hasOpenDependency(other)) {
        return false;
      }
      const maxMinutes = this.maxMinutesAt(other);

      return maxMinutes !== undefined && this.conflictHolding(other, maxMinutes) === undefined;
    });
  }

  /** The task that runs the same stage. A dead driver, or a run longer than the limit, does not block the stage. */
  private occupant(task: TaskState, maxMinutes: number): TaskState | undefined {
    return this.input.tasks.find(
      other =>
        other.id !== task.id &&
        other.status === 'running' &&
        other.stage === task.stage &&
        this.maxMinutesAt(other) !== undefined &&
        !this.isPast(other.updatedAt, maxMinutes) &&
        this.input.isDriverAlive(other.id)
    );
  }

  /**
   * The oldest open conflict that goes before this task. One with an open dependency holds nobody, because that
   * dependency may be waiting here.
   */
  private olderConflict(task: TaskState): TaskState | undefined {
    return this.ahead(task).find(
      other => other.openConflict !== undefined && HOLDING_STATUSES.has(other.status) && !this.hasOpenDependency(other)
    );
  }
}

/** 'T-126 to merge its conflict fix', or 'T-127 to finish "<stage>"'; follows "waits for". */
export function stageHoldSubject({ taskId, reason }: StageHold, stage: string): string {
  return reason === 'conflict' ? `${taskId} to merge its conflict fix` : `${taskId} to finish "${stage}"`;
}
