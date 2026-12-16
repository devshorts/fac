import type { InboxRunChannel } from './driver-run-channel.js';
import type { TaskRecord } from './driver-task-record.js';

/** The task a stage runs for and how to reach it while it runs. */
export interface StageRun {
  record: TaskRecord;
  channel: InboxRunChannel;
  /** Feedback from a reply at the gate: resume the stage's last session with it. */
  revision?: string;
}
