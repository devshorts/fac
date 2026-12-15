import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { TaskView } from '../engine/task-view.js';
import { buildChat } from '../views/chat-model.js';
import { findTaskArtifacts } from '../views/task-artifacts.js';
import { buildDecisions } from '../views/task-decisions.js';
import { listTaskFiles, readTaskFileLines } from '../views/task-files.js';
import { sessionLabel } from '../views/task-labels.js';
import { taskStats } from '../views/task-stats.js';
import type { RunLogCaches } from './run-log-caches.js';
import { buildTaskRow } from './task-row.js';
import { BRIEF_LINES, CHAT_TAIL_ENTRIES, type TaskDetailResponse } from './web-api-contracts.js';

const BRIEF_FILE = 'brief.md';
const DECISIONS_FILE = 'decisions.md';

/** The task row plus the brief, artifacts, decisions, chat tail, stats and session the detail panel shows. */
export function buildTaskDetailResponse(app: FactoryAppApi, logs: RunLogCaches, view: TaskView): TaskDetailResponse {
  const { task } = view;
  const taskDir = app.paths.taskDir(task.id);
  const files = listTaskFiles(taskDir);
  const fileLines = files.map((name) => ({ name, lines: readTaskFileLines(taskDir, name) }));
  const events = app.inboxEvents(task.id);
  const chat = buildChat(events, logs.chats.read(task.id, task.runs));
  return {
    ...buildTaskRow(app, logs, view),
    briefMarkdown: readTaskFileLines(taskDir, BRIEF_FILE).slice(0, BRIEF_LINES).join('\n'),
    files,
    artifacts: findTaskArtifacts(fileLines, chat),
    decisions: buildDecisions(events, readTaskFileLines(taskDir, DECISIONS_FILE)),
    chatTail: chat.slice(-CHAT_TAIL_ENTRIES),
    stats: taskStats(task, app.config.workflow.stages.map((stage) => stage.name)),
    session: sessionLabel(task),
  };
}
