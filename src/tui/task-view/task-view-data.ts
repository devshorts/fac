import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import type { RunChatCache } from '../../views/run-chat-cache.js';
import type { RunLogLinkScanner } from '../../views/run-log-link-scanner.js';
import type { TaskFileLines } from '../../views/task-artifacts.js';

import { conversationRuns } from '../../engine/task-view.js';
import { readTaskFileLines } from '../../views/task-files.js';
import { buildTaskViewModel, type TaskViewModel } from './task-view-model.js';

export interface TaskViewData {
  readonly model: TaskViewModel;
  readonly files: readonly TaskFileLines[];
}

export interface TaskViewDataRequest {
  readonly app: FactoryAppApi;
  readonly chats: RunChatCache;
  readonly links: RunLogLinkScanner;
  readonly view: TaskView;
  /** Task file names in Context order. */
  readonly files: readonly string[];
}

/** Reads the task files, inbox and run logs the task view shows, then builds its model. */
export function readTaskViewData({ app, chats, links, view, files }: TaskViewDataRequest): TaskViewData {
  const taskId = view.task.id;
  const taskDir = app.paths.taskDir(taskId);
  const fileTexts = files.map(name => ({ name, lines: readTaskFileLines(taskDir, name) }));

  const model = buildTaskViewModel({
    view,
    config: app.config,
    files: fileTexts,
    events: app.inboxEvents(taskId),
    runChats: chats.read(taskId, conversationRuns(view)),
    runLogLinks: links.read(taskId, view.task.runs),
    taskDir,
  });

  return { model, files: fileTexts };
}
