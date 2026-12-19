import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import type { BoardLink } from '../../views/gate-boards.js';
import type { RunChatCache } from '../../views/run-chat-cache.js';
import type { RunLogLinkScanner } from '../../views/run-log-link-scanner.js';
import type { TaskFileLines } from '../../views/task-artifacts.js';

import { readConversation } from '../../views/task-conversation.js';
import { readTaskFileLines } from '../../views/task-files.js';
import { type ToolTimingRow, toolTimingRows } from '../../views/tool-timing.js';
import { buildTaskViewModel, type TaskViewModel } from './task-view-model.js';

export interface TaskViewData {
  readonly model: TaskViewModel;
  readonly files: readonly TaskFileLines[];
  /** toolTimingRows of the task's runs, longest first. */
  readonly toolTimings: readonly ToolTimingRow[];
}

export interface TaskViewDataRequest {
  readonly app: FactoryAppApi;
  readonly chats: RunChatCache;
  readonly links: RunLogLinkScanner;
  readonly view: TaskView;
  /** Task file names in Context order. */
  readonly files: readonly string[];
  /** The canvas or boards of the gate; [] unless the task waits at a valid gate. */
  readonly boardLinks: readonly BoardLink[];
}

/** Reads the task files, inbox and run logs the task view shows, then builds its model. */
export function readTaskViewData({ app, chats, links, view, files, boardLinks }: TaskViewDataRequest): TaskViewData {
  const taskId = view.task.id;
  const taskDir = app.paths.taskDir(taskId);
  const fileTexts = files.map(name => ({ name, lines: readTaskFileLines(taskDir, name) }));

  const model = buildTaskViewModel({
    view,
    config: app.config,
    files: fileTexts,
    ...readConversation(app, { view, chats }),
    runLogLinks: links.read(taskId, view.task.runs),
    taskDir,
    boardLinks,
  });

  return { model, files: fileTexts, toolTimings: toolTimingRows(chats.read(taskId, view.task.runs)) };
}
