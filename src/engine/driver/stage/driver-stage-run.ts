import type { TouchedScopes } from '../checks/task-scopes.js';
import type { TaskRecord } from '../driver-task-record.js';
import type { StageRunChannel } from '../personas/driver-run-channel.js';

/** The task a stage runs for and how to reach it while it runs. */
export interface StageRun {
  record: TaskRecord;
  channel: StageRunChannel;
  /** A reply at the gate asked for this run: resume each persona of the latest round with pendingFeedback. */
  revising: boolean;
  /** Replaces pendingFeedback as the run's feedback, for a retry that adds a problem to it. */
  feedback?: string;
  /** What the task touched when the stage started; empty for a stage that runs no persona or command. */
  touched: TouchedScopes;
}

/** What the driver asks for; StageExecutor.execute adds the scopes. */
export type StageRequest = Omit<StageRun, 'touched'>;
