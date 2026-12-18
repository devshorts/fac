import type { Gate } from '../../../config/schema.js';
import type { StageHold } from '../../../queue/stage-holds.js';
import type { NeverDoneStatus, RunRecord, TaskState } from '../../../tasks/task-state.js';

/**
 * The conversation with the agent that updates the brief of a task before it starts. waiting: a message no agent has
 * read, and none at work. updating: an agent is at work on the brief. failed: the last turn did not finish, see error.
 * idle: the agent or the first stage received every message.
 */
export type BriefChatView =
  | { status: 'failed'; runs: RunRecord[]; error: string }
  | { status: 'idle' | 'updating' | 'waiting'; runs: RunRecord[] };

/** The dependencies that will never be done, by how they ended. */
export type EndedDependencies = Readonly<Record<NeverDoneStatus, readonly string[]>>;

export interface TaskView {
  task: TaskState;
  driverAlive: boolean;
  /** ISO start time in driver.lock; set only while driverAlive. */
  driverStartedAt?: string;
  /** hearsStageMessages: an agent of the current stage would hear a message now. */
  canTalk: boolean;
  /** status is running but no live driver holds the lock (crashed). */
  stale: boolean;
  /**
   * Answered or resumed, and no driver has read it: the task goes on once a slot is free. needsYou and stale are then
   * false.
   */
  waitsForSlot: boolean;
  /** Most recent run, if any. */
  lastRun?: RunRecord;
  /** Waiting on the human: awaiting_gate, brainstorming, blocked, failed, stale, or awaiting_tasks with a cancelled or split dependency. */
  needsYou: boolean;
  gate: Gate | undefined;
  /** URL recorded by `fac artifact`; absent until recorded. */
  artifactUrl?: string;
  /** The current stage's gate.json lists boards and has no published URL. */
  boardsUnpublished: boolean;
  /** Ids of the tasks whose parent is this task, ascending; [] when there are none. */
  children: string[];
  /** Ids of the dependencies that are not done, in any status of the task; [] once it is done, cancelled or split. */
  waitsFor: string[];
  /** The ids of waitsFor whose task will never be done. */
  ended: EndedDependencies;
  /** The task that keeps this one out of its stage; only while awaiting_tasks. */
  stageHold?: StageHold;
  /** Questions in a valid gate.json of the current stage; undefined unless the task is awaiting_gate with one. */
  gateQuestionCount?: number;
  /** Absent when nobody has talked to the brief agent. */
  briefChat?: BriefChatView;
}

/** Every run the task's chat shows: the brief agent's, then the stages'. */
export function conversationRuns(view: Pick<TaskView, 'briefChat' | 'task'>): RunRecord[] {
  return [...(view.briefChat?.runs ?? []), ...view.task.runs];
}
