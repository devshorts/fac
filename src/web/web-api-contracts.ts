import type { TaskView } from '../engine/tasks/view/task-view.js';
import type { GateQuestions } from '../tasks/gate-questions.js';
import type { ChatEntry } from '../views/chat-model.js';
import type { BoardLink } from '../views/gate-boards.js';
import type { PullRequestRef } from '../views/pull-request-ref.js';
import type { RunExplanations } from '../views/run-explanations.js';
import type { StageTimeline } from '../views/stage-timeline.js';
import type { Artifact } from '../views/task-artifacts.js';
import type { StagePersona } from '../views/task-labels.js';
import type { TaskStats } from '../views/task-stats.js';

/**
 * JSON shapes of the `fac web` API. Imported by the server and by the page (web/), so every module this file
 * reaches must stay free of node:* imports; `tsc -p web/tsconfig.json` fails otherwise.
 */

export type TaskGate =
  | {
      kind: 'questions';
      questions: GateQuestions;
      /** Question id -> `fac answer` command line. */
      answerCommands: Record<string, string>;
      /** Board urls are paths on this server. */
      boards: readonly BoardLink[];
    }
  /** The FactoryError message of app.gateQuestions. */
  | { kind: 'problem'; message: string };

/** What the user runs next for a needsYou task. */
export type NextCommand =
  /** awaiting_gate: `fac approve <id>`. */
  | { kind: 'approve'; command: string }
  /** blocked or failed: `fac resume <id>`. */
  | { kind: 'resume'; command: string }
  /**
   * stale: task.note or "driver stopped". awaiting_tasks with a cancelled dependency: how to go on without it.
   * brainstorming: how to talk and how to end; may name `fac say <id>` and `fac brainstorm <id> --off`.
   */
  | { kind: 'none'; note: string };

export interface TaskRow {
  view: TaskView;
  /** Workflow stage names the task runs through, after size skips. */
  stages: string[];
  /** The current stage's persona, runner and model; undefined unless the stage lists exactly one. */
  persona: StagePersona | undefined;
  pullRequest: PullRequestRef | undefined;
  /** waitingLabel: what a needsYou task waits for, in words. */
  waiting: string | undefined;
  /** The file the current stage's gate is about. */
  keyFile: string | undefined;
  /** Only when status is awaiting_gate. */
  gate: TaskGate | undefined;
  /** Only when view.needsYou. */
  next: NextCommand | undefined;
  /** `fac open <id>`. */
  openCommand: string;
}

/** GET /api/dashboard. */
export interface DashboardResponse {
  /** Workflow stage names, in order. */
  stages: string[];
  /** Needs-you first, then running, then the rest, each by id (the TUI's order); done tasks included. */
  tasks: TaskRow[];
}

/** GET /api/tasks/:id. */
export interface TaskDetailResponse extends TaskRow {
  /** First BRIEF_LINES lines of brief.md; '' when missing. */
  briefMarkdown: string;
  /** Task markdown files in tab order. */
  files: string[];
  artifacts: Artifact[];
  decisions: string[];
  /** Last CHAT_TAIL_ENTRIES chat entries, oldest first. */
  chatTail: ChatEntry[];
  stats: TaskStats;
  /** Where the time went, as of this response. */
  timeline: StageTimeline;
  /** What each run of view.task.runs did and why it started. */
  runs: RunExplanations;
  /** "<session name> (<session id>)" of the latest agent session. */
  session: string | undefined;
}

export const BRIEF_LINES = 80;
export const CHAT_TAIL_ENTRIES = 20;

export interface ApiError {
  error: string;
}

/** Data of an SSE `event: tasks` message: the ids whose files changed, sorted and unique. */
export interface TasksChangedEvent {
  taskIds: string[];
}

export const TASKS_EVENT = 'tasks';
