import type { ConfiguredWorkflow, FactoryConfig } from '../config/schema.js';
import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { EndedDependencies, TaskView } from '../engine/tasks/view/task-view.js';
import type { NeverDoneStatus, TaskState } from '../tasks/task-state.js';
import type { TaskFileLines } from '../views/task-artifacts.js';
import type { RunLogCaches } from './run-log-caches.js';
import type { DashboardResponse, NextCommand, TaskGate, TaskRow } from './web-api-contracts.js';

import { FactoryError } from '../engine/errors.js';
import { addDependencyCommandLine, removeDependencyCommandLine } from '../engine/tasks/queue/dependency-wait.js';
import { configForTask } from '../engine/workflow/task-workflow.js';
import { NEVER_DONE_STATUSES } from '../tasks/task-state.js';
import { brainstormNote } from '../views/brainstorm-text.js';
import { boardPath, gateBoardLinks } from '../views/gate-boards.js';
import { findPullRequest } from '../views/pull-request-ref.js';
import { answerCommandLine, approveCommandLine, openCommandLine, resumeCommandLine } from '../views/task-commands.js';
import { readTaskFiles } from '../views/task-files.js';
import { gateKeyFile, type StagePersona, stagePersonas, waitingLabel } from '../views/task-labels.js';
import { dashboardRows } from '../views/task-order.js';
import { taskStageStrip } from '../views/task-stages.js';

const STALE_NOTE = 'driver stopped';

function taskGate(app: FactoryAppApi, view: TaskView): TaskGate | undefined {
  if (view.task.status !== 'awaiting_gate' || view.waitsForSlot) {
    return undefined;
  }
  try {
    const questions = app.gateQuestions(view.task.id);

    const answerCommands = Object.fromEntries(
      questions.questions.map(question => [question.id, answerCommandLine(view.task.id, question)])
    );

    const boards = gateBoardLinks(questions, name => boardPath(view.task.id, name));

    return { kind: 'questions', questions, answerCommands, boards };
  } catch (error) {
    if (error instanceof FactoryError) {
      return { kind: 'problem', message: error.message };
    }
    throw error;
  }
}

/** How a dependency ended, and what the person can do besides dropping it. */
const ENDINGS: Readonly<Record<NeverDoneStatus, { verb: string; advice: (taskId: string) => string[] }>> = {
  cancelled: { verb: 'is cancelled', advice: () => [] },
  split: {
    verb: 'was split',
    advice: taskId => [`Run \`${addDependencyCommandLine(taskId, '<part>')}\` for each part to wait for.`],
  },
};

/** What to do about the first dependency that will never be done; undefined when there is none. */
function endedDependencyNote(taskId: string, ended: EndedDependencies): string | undefined {
  const [first] = NEVER_DONE_STATUSES.flatMap(ending => ended[ending].map(id => ({ id, ...ENDINGS[ending] })));
  if (first === undefined) {
    return undefined;
  }
  const { id, verb, advice } = first;

  return [
    `${id} ${verb}, so it will never be done.`,
    ...advice(taskId),
    `To go on without it, run \`${removeDependencyCommandLine(taskId, id)}\`.`,
  ].join(' ');
}

function nextCommand(view: TaskView): NextCommand | undefined {
  const { task } = view;
  if (!view.needsYou) {
    return undefined;
  }
  if (view.stale) {
    return { kind: 'none', note: task.note ?? STALE_NOTE };
  }
  const heldNote = brainstormNote(task);
  if (heldNote !== undefined) {
    return { kind: 'none', note: heldNote };
  }
  if (task.status === 'awaiting_gate') {
    return { kind: 'approve', command: approveCommandLine(task.id) };
  }

  const endedNote = task.status === 'awaiting_tasks' ? endedDependencyNote(task.id, view.ended) : undefined;
  if (endedNote !== undefined) {
    return { kind: 'none', note: endedNote };
  }

  return { kind: 'resume', command: resumeCommandLine(task.id) };
}

/** A task, the config it runs under and its files, read once so the row and the detail share them. */
export interface TaskRowSource {
  readonly view: TaskView;
  readonly taskConfig: FactoryConfig;
  readonly files: readonly TaskFileLines[];
}

export function readTaskRowSource(app: FactoryAppApi, view: TaskView): TaskRowSource {
  return {
    view,
    taskConfig: configForTask(app.config, view.task),
    files: readTaskFiles(app.paths.taskDir(view.task.id)),
  };
}

/** Task file texts plus command-run log lines that mention a pull request. */
function pullRequestTexts(logs: RunLogCaches, { view, files }: TaskRowSource): string[] {
  return [...files.map(file => file.lines.join('\n')), ...logs.links.read(view.task.id, view.task.runs)];
}

/** The persona of a stage that lists exactly one, whatever the task's size. */
function solePersona(
  config: ConfiguredWorkflow,
  { stage, stageFailures }: Pick<TaskState, 'stage' | 'stageFailures'>
): StagePersona | undefined {
  const [persona, ...others] = stagePersonas(config, { stage, stageFailures });

  return others.length === 0 ? persona : undefined;
}

/** Everything the dashboard table and the "Waiting on you" cards show for one task. */
export function buildTaskRow(app: FactoryAppApi, logs: RunLogCaches, source: TaskRowSource): TaskRow {
  const { view, taskConfig } = source;
  const { task } = view;
  const keyFile = gateKeyFile(taskConfig, task.stage);

  return {
    view,
    stages: taskStageStrip(taskConfig.workflow, task),
    persona: solePersona(taskConfig, task),
    pullRequest: findPullRequest(pullRequestTexts(logs, source)),
    waiting: waitingLabel(view, keyFile),
    keyFile,
    gate: taskGate(app, view),
    next: nextCommand(view),
    openCommand: openCommandLine(task.id),
  };
}

/** The workflow's stages and one row per task, in the TUI's order with done tasks included. */
export function buildDashboardResponse(app: FactoryAppApi, logs: RunLogCaches): DashboardResponse {
  return {
    stages: app.config.workflow.stages.map(stage => stage.name),
    tasks: dashboardRows(app.listTasks(), true).map(row => buildTaskRow(app, logs, readTaskRowSource(app, row.view))),
  };
}
