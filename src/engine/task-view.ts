import type { Gate } from '../config/schema.js';
import type { RunRecord, TaskState } from '../tasks/task-state.js';

export interface TaskView {
  task: TaskState;
  driverAlive: boolean;
  /** ISO start time in driver.lock; set only while driverAlive. */
  driverStartedAt?: string;
  /** status is running but no live driver holds the lock (crashed). */
  stale: boolean;
  /** Most recent run, if any. */
  lastRun?: RunRecord;
  /** Waiting on the human: awaiting_gate, blocked, failed, or stale. */
  needsYou: boolean;
  gate: Gate | undefined;
  /** URL recorded by `fac artifact`; absent until recorded. */
  artifactUrl?: string;
  /** The current stage's gate.json lists boards and has no published URL. */
  boardsUnpublished: boolean;
  /** Ids of the tasks whose parent is this task, ascending; [] when there are none. */
  children: string[];
  /** Questions in a valid gate.json of the current stage; undefined unless the task is awaiting_gate with one. */
  gateQuestionCount?: number;
}
