import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { RunLogCaches } from './run-log-caches.js';

import { conversationRuns, type TaskView } from '../engine/tasks/view/task-view.js';
import { buildDecisionLog } from '../tasks/decision-log.js';
import { TASK_BRIEF_FILE } from '../tasks/task-brief.js';
import { buildChat } from '../views/chat-model.js';
import { explainRuns } from '../views/run-explanations.js';
import { buildStageTimeline } from '../views/stage-timeline.js';
import { findTaskArtifacts } from '../views/task-artifacts.js';
import { buildDecisions } from '../views/task-decisions.js';
import { DECISIONS_FILE, linesOfTaskFile } from '../views/task-files.js';
import { sessionLabel } from '../views/task-labels.js';
import { taskStats } from '../views/task-stats.js';
import { buildTaskRow, readTaskRowSource } from './task-row.js';
import { BRIEF_LINES, CHAT_TAIL_ENTRIES, type TaskDetailResponse } from './web-api-contracts.js';

export interface TaskDetailInput {
  readonly view: TaskView;
  readonly now: Date;
}

/** The task row plus the brief, artifacts, decisions, chat tail, stats, stage times and session the detail panel shows. */
export function buildTaskDetailResponse(
  app: FactoryAppApi,
  logs: RunLogCaches,
  { view, now }: TaskDetailInput
): TaskDetailResponse {
  const { task } = view;
  const source = readTaskRowSource(app, view);
  const { files, taskConfig } = source;
  const events = app.inboxEvents(task.id);
  const chat = buildChat(events, logs.chats.read(task.id, conversationRuns(view)));

  return {
    ...buildTaskRow(app, logs, source),
    briefMarkdown: linesOfTaskFile(files, TASK_BRIEF_FILE).slice(0, BRIEF_LINES).join('\n'),
    files: files.map(file => file.name),
    artifacts: findTaskArtifacts({ artifactUrl: view.artifactUrl, ticket: task.ticket, files, chat }),
    decisions: buildDecisions(buildDecisionLog(task.id, events), linesOfTaskFile(files, DECISIONS_FILE)),
    chatTail: chat.slice(-CHAT_TAIL_ENTRIES),
    stats: taskStats(
      task,
      taskConfig.workflow.stages.map(stage => stage.name)
    ),
    timeline: buildStageTimeline({ view, config: taskConfig, events, now }),
    runs: explainRuns({ view, config: taskConfig, events, now, logs: logs.evidence.forTask(task.id) }),
    session: sessionLabel(task),
  };
}
