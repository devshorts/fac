import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { RunChatCache } from './run-chat-cache.js';
import { readTaskFileLines } from './task-files.js';
import { buildTaskViewModel, type TaskFileText, type TaskViewModel } from './task-view-model.js';

export interface TaskViewData {
  readonly model: TaskViewModel;
  readonly files: readonly TaskFileText[];
}

export interface TaskViewDataRequest {
  readonly app: FactoryAppApi;
  readonly chats: RunChatCache;
  readonly view: TaskView;
  /** Task file names in tab order. */
  readonly files: readonly string[];
  /** Columns available for text. */
  readonly width: number;
}

/** Reads the task files, inbox and run logs the task view shows, then builds its model. */
export function readTaskViewData({ app, chats, view, files, width }: TaskViewDataRequest): TaskViewData {
  const taskId = view.task.id;
  const taskDir = app.paths.taskDir(taskId);
  const fileTexts = files.map((name) => ({ name, lines: readTaskFileLines(taskDir, name) }));
  const model = buildTaskViewModel({
    view,
    config: app.config,
    files: fileTexts,
    events: app.inboxEvents(taskId),
    runChats: chats.read(taskId, view.task.runs),
    width,
  });
  return { model, files: fileTexts };
}
