import path from 'node:path';

import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import type { RunChatCache } from '../../views/run-chat-cache.js';
import type { RunLogLinkScanner } from '../../views/run-log-link-scanner.js';

import { configForTask } from '../../engine/workflow/task-workflow.js';
import { RunLogReader } from '../../logs/run-log-reader.js';
import { buildDecisionLog } from '../../tasks/decision-log.js';
import { GATE_QUESTIONS_FILE, stageMarkdownFiles } from '../../tasks/gate-questions.js';
import { briefLead } from '../../tasks/pr-body-sources.js';
import { TASK_BRIEF_FILE } from '../../tasks/task-brief.js';
import { isStopped, type RunRecord } from '../../tasks/task-state.js';
import { type AgentReply, lastReply } from '../../views/chat-model.js';
import { withToolDurations } from '../../views/log-tool-durations.js';
import { runModelLabel } from '../../views/run-model-label.js';
import { type ArtifactSource, findTaskLinks, type TaskArtifacts, taskTextSources } from '../../views/task-artifacts.js';
import { type Attention, buildAttention } from '../../views/task-attention.js';
import { buildDecisions } from '../../views/task-decisions.js';
import {
  DECISIONS_FILE,
  linesOfTaskFile,
  listTaskFiles,
  readTaskFile,
  readTaskFileLines,
} from '../../views/task-files.js';
import { sessionResumeCommandLine } from '../../views/task-labels.js';
import { promptRoute } from '../prompt-route.js';

export const LOG_TAIL_LINES = 15;
const RAW_LINES_SCANNED = 400;

export interface TaskDetailData {
  readonly resumeCommand: string | undefined;
  readonly files: readonly string[];
  readonly logTitle: string;
  readonly logLines: readonly string[];
}

export const EMPTY_DETAIL: TaskDetailData = { resumeCommand: undefined, files: [], logTitle: 'Log', logLines: [] };

function resumeCommand(app: FactoryAppApi, taskId: string): string | undefined {
  try {
    const target = app.resumeTarget(taskId);

    return target === undefined ? undefined : sessionResumeCommandLine(target);
  } catch {
    return undefined;
  }
}

function logTail(app: FactoryAppApi, view: TaskView): string[] {
  const run = view.lastRun;
  if (run === undefined) {
    return [];
  }
  if (run.logPath === undefined) {
    return run.skipReason === undefined ? [] : [`Skipped: ${run.skipReason}`];
  }
  const reader = new RunLogReader(path.join(app.paths.taskDir(view.task.id), run.logPath));

  const formatted = withToolDurations({
    raws: reader.tail(RAW_LINES_SCANNED),
    format: raw => app.formatLogLine(run, raw),
    parser: app.toolCallParser(run),
  });

  return formatted.filter(line => line !== undefined).slice(-LOG_TAIL_LINES);
}

function logTitle(run: RunRecord | undefined): string {
  if (run === undefined) {
    return 'Log';
  }
  const model = runModelLabel(run);

  return `Log: ${run.stage} (${run.runId})${model === undefined ? '' : `, model ${model}`}`;
}

/** Reads everything the detail and log panes show for one task. */
export function readTaskDetail(app: FactoryAppApi, view: TaskView): TaskDetailData {
  return {
    resumeCommand: resumeCommand(app, view.task.id),
    files: listTaskFiles(app.paths.taskDir(view.task.id)),
    logTitle: logTitle(view.lastRun),
    logLines: logTail(app, view),
  };
}

/** What the dashboard detail pane reads from disk for one task, besides the change size. */
export interface DetailPaneSources {
  readonly attention: Attention;
  readonly decisions: readonly string[];
  readonly artifacts: TaskArtifacts;
  /** briefLead of brief.md; '' when the file is missing or has no paragraph. */
  readonly briefLead: string;
  /** What the brief agent said last; set only for a queued task whose briefChat is idle. */
  readonly briefReply: AgentReply | undefined;
}

/** Raw lines of the latest command run of the current stage; [] when the stage has none. */
function stageCommandLog(app: FactoryAppApi, view: TaskView): string[] {
  const { task } = view;
  const run = task.runs.findLast(candidate => candidate.stage === task.stage && candidate.kind === 'command');
  if (run?.logPath === undefined) {
    return [];
  }

  return new RunLogReader(path.join(app.paths.taskDir(task.id), run.logPath)).tail(RAW_LINES_SCANNED);
}

/** Why the task needs the person; `texts` are the task files its failure is explained from. */
export function readAttention(app: FactoryAppApi, view: TaskView, texts: readonly ArtifactSource[]): Attention {
  const { task } = view;
  const taskDir = app.paths.taskDir(task.id);
  const stopped = isStopped(task.status);
  const stageFiles = stopped ? stageMarkdownFiles(configForTask(app.config, task), task.stage) : [];

  return buildAttention({
    view,
    stageMarkdown: stageFiles.flatMap(name => texts.filter(text => text.source === name)),
    commandLog: stopped ? stageCommandLog(app, view) : [],
    gateJson: task.status === 'awaiting_gate' ? readTaskFile(taskDir, GATE_QUESTIONS_FILE) : undefined,
  });
}

function readBriefReply({ task, briefChat }: TaskView, chats: RunChatCache): AgentReply | undefined {
  if (promptRoute(task) !== 'brief' || briefChat?.status !== 'idle') {
    return undefined;
  }

  return lastReply(chats.read(task.id, briefChat.runs.slice(-1)));
}

/** Reads the task files, inbox, gate.json and run logs the detail pane shows. */
export function readDetailPane(
  app: FactoryAppApi,
  request: { view: TaskView; files: readonly string[]; chats: RunChatCache; links: RunLogLinkScanner }
): DetailPaneSources {
  const { task } = request.view;
  const taskDir = app.paths.taskDir(task.id);
  const files = request.files.map(name => ({ name, lines: readTaskFileLines(taskDir, name) }));

  return {
    attention: readAttention(app, request.view, taskTextSources(files, [])),
    decisions: buildDecisions(
      buildDecisionLog(task.id, app.inboxEvents(task.id)),
      linesOfTaskFile(files, DECISIONS_FILE)
    ),
    artifacts: findTaskLinks({
      artifactUrl: request.view.artifactUrl,
      ticket: task.ticket,
      files,
      chat: [],
      runLogLinks: request.links.read(task.id, task.runs),
    }),
    briefLead: briefLead(linesOfTaskFile(files, TASK_BRIEF_FILE).join('\n')),
    briefReply: readBriefReply(request.view, request.chats),
  };
}
