import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { ConfiguredWorkflow } from '../../config/schema.js';
import type { TaskView } from '../../engine/engine-contracts.js';
import type { InboxEvent, TicketRef } from '../../tasks/task-state.js';
import type { ChatBlock, ChatEntry } from '../../views/chat-model.js';
import type { BoardLink } from '../../views/gate-boards.js';
import type { PullRequestRef } from '../../views/pull-request-ref.js';
import type { TaskViewLayout } from '../screen-layout.js';

import { configForTask } from '../../engine/workflow/task-workflow.js';
import { buildDecisionLog } from '../../tasks/decision-log.js';
import { BOARDS_NOT_PUBLISHED } from '../../tasks/gate-questions.js';
import { TASK_BRIEF_FILE } from '../../tasks/task-brief.js';
import { boardLinkLabel } from '../../views/gate-boards.js';
import { type Artifact, findTaskLinks, type TaskFileLines } from '../../views/task-artifacts.js';
import { conversationOf, type ConversationSources } from '../../views/task-conversation.js';
import { decisionLogLines } from '../../views/task-decisions.js';
import { DECISIONS_FILE, linesOfTaskFile } from '../../views/task-files.js';
import { scopesLabel, sessionLabel, sizeDetailLabel } from '../../views/task-labels.js';
import { filterToolTimingRows, type ToolTimingRow } from '../../views/tool-timing.js';
import { safeLinkUrl } from '../terminal/terminal-hyperlink.js';
import { renderMarkdown } from '../text/markdown-lines.js';
import { plainLine, span, type Span, type StyledLine } from '../text/styled-text.js';
import { labelledRow, wrapLines, wrapSpans } from '../text/word-wrap.js';
import { chatLines } from './chat-lines.js';
import { buildHeader, type TaskViewHeader } from './task-view-header.js';
import { shownFile, type ViewState } from './task-view-state.js';
import { timingLines } from './timing-lines.js';

/** A labelled task fact the Links card shows after the links. */
export interface TaskFact {
  readonly label: string;
  readonly value: string;
}

export interface ArtifactsSummary {
  readonly pullRequest: PullRequestRef | undefined;
  readonly branch: string;
  /** The scopes when the task touches any, the size with its source, then the latest agent session once one exists. */
  readonly facts: readonly TaskFact[];
  /** Task files named design*.md, each with a file:// url. */
  readonly designFiles: readonly Artifact[];
  /**
   * Selectable links in display order: the PR url first (when found), then the design canvas recorded by
   * `fac artifact`, then claude.ai artifact links, then the gate's boards. c/o act on these.
   */
  readonly links: readonly Artifact[];
}

/** The Links card body; `selectableRows[i]` is the row of links[i]. */
export interface ArtifactLines {
  readonly lines: readonly StyledLine[];
  readonly selectableRows: readonly number[];
}

/** Everything the task view is built from; read by the caller, so this module stays pure. */
export interface TaskViewSources extends ConversationSources {
  readonly view: TaskView;
  readonly config: ConfiguredWorkflow;
  readonly files: readonly TaskFileLines[];
  /** From RunLogLinkScanner.read. */
  readonly runLogLinks: readonly string[];
  /** The task folder, for design file urls. */
  readonly taskDir: string;
  /** The canvas or boards of the gate; [] unless the task waits at a valid gate. */
  readonly boardLinks: readonly BoardLink[];
}

export interface TaskViewModel {
  readonly header: TaskViewHeader;
  /** brief.md source lines (rendered at the card or tab width later). */
  readonly brief: readonly string[];
  readonly artifacts: ArtifactsSummary;
  /** BOARDS_NOT_PUBLISHED when the current gate has unpublished design boards. */
  readonly boardsNotice: string | undefined;
  readonly decisions: readonly string[];
  readonly chat: readonly ChatBlock[];
  /** What the Overview cards derive at draw time, because it depends on the time or the card width. */
  readonly overview: {
    readonly view: TaskView;
    /** After configForTask. */
    readonly config: TaskViewSources['config'];
    readonly events: readonly InboxEvent[];
  };
}

const DESIGN_FILE = /^design.*\.md$/;
const LABEL_WIDTH = 8;

function designFileArtifacts(taskDir: string, files: readonly TaskFileLines[]): Artifact[] {
  return files.flatMap(file => {
    if (!DESIGN_FILE.test(file.name)) {
      return [];
    }
    const url = safeLinkUrl(pathToFileURL(path.join(taskDir, file.name)).href);

    return url === undefined ? [] : [{ label: file.name, url }];
  });
}

export function buildArtifactsSummary(request: {
  branch: string;
  facts: readonly TaskFact[];
  /** The canvas link recorded by `fac artifact`. */
  canvasUrl: string | undefined;
  ticket: TicketRef | undefined;
  /** Absolute task folder, for design file urls. */
  taskDir: string;
  files: readonly TaskFileLines[];
  chat: readonly ChatEntry[];
  runLogLinks: readonly string[];
  /** Listed last, each url once. */
  boardLinks: readonly BoardLink[];
}): ArtifactsSummary {
  const found = findTaskLinks({
    artifactUrl: request.canvasUrl,
    ticket: request.ticket,
    files: request.files,
    chat: request.chat,
    runLogLinks: request.runLogLinks,
  });

  const listed = new Set(found.links.map(link => link.url));

  const boards = request.boardLinks
    .filter(link => !listed.has(link.url))
    .map(link => ({ label: boardLinkLabel(link), url: link.url }));

  return {
    ...found,
    links: [...found.links, ...boards],
    branch: request.branch,
    facts: request.facts,
    designFiles: designFileArtifacts(request.taskDir, request.files),
  };
}

function linkSpan(text: string, url: string): Span {
  return span(text, 'code', { underline: true, url });
}

function pullRequestSpans(pullRequest: PullRequestRef): Span[] {
  const state = pullRequest.state === undefined ? [] : [span(` ${pullRequest.state}`, 'text')];

  return [span(`#${pullRequest.number}`, 'cyan', { bold: true, url: pullRequest.url }), ...state];
}

interface ArtifactRow {
  /** Dim label column; rows without one wrap under the same indent. */
  readonly label?: string;
  readonly value: readonly Span[];
  /** Index into ArtifactsSummary.links when the row is selectable. */
  readonly link: number | undefined;
}

function artifactRows(summary: ArtifactsSummary): ArtifactRow[] {
  const { pullRequest } = summary;

  const prRow: ArtifactRow[] =
    pullRequest === undefined ? [] : [{ label: 'PR', value: pullRequestSpans(pullRequest), link: 0 }];

  const branchRow: ArtifactRow = { label: 'branch', value: [span(summary.branch, 'text')], link: undefined };

  const designRows = summary.designFiles.map(file => ({
    label: 'design',
    value: [linkSpan(file.label, file.url)],
    link: undefined,
  }));

  const linkRows = summary.links.flatMap((artifact, index): ArtifactRow[] =>
    pullRequest !== undefined && index === 0
      ? []
      : [{ value: [span(`${artifact.label}  `, 'dim'), linkSpan(artifact.url, artifact.url)], link: index }]
  );

  const factRows = summary.facts.map(fact => ({
    label: fact.label,
    value: [span(fact.value, 'text')],
    link: undefined,
  }));

  if (prRow.length === 0 && designRows.length === 0 && linkRows.length === 0) {
    return [branchRow, { value: [span('No links yet.', 'dim')], link: undefined }, ...factRows];
  }

  return [...prRow, branchRow, ...designRows, ...linkRows, ...factRows];
}

function artifactRowLines(row: ArtifactRow, width: number): StyledLine[] {
  if (row.label === undefined) {
    return wrapSpans(row.value, { width, indent: LABEL_WIDTH });
  }

  return labelledRow(row.label, row.value, { labelWidth: LABEL_WIDTH, width });
}

/** The Links card body: PR, branch, design files, other links, then the task facts, each wrapped to `width`. */
export function artifactLines(summary: ArtifactsSummary, width: number): ArtifactLines {
  const lines: StyledLine[] = [];
  const selectableRows: number[] = [];

  for (const row of artifactRows(summary)) {
    if (row.link !== undefined) {
      selectableRows[row.link] = lines.length;
    }
    lines.push(...artifactRowLines(row, width));
  }

  return { lines, selectableRows };
}

function taskFacts(view: TaskView): TaskFact[] {
  const scopes = scopesLabel(view.task);
  const scopesFact = scopes === undefined ? [] : [{ label: 'scopes', value: scopes }];
  const session = sessionLabel(view.task);
  const sessionFact = session === undefined ? [] : [{ label: 'session', value: session }];

  return [...scopesFact, { label: 'size', value: sizeDetailLabel(view) }, ...sessionFact];
}

/** Assembles everything the task view shows except the per-width rendering. */
export function buildTaskViewModel(sources: TaskViewSources): TaskViewModel {
  const { entries, blocks } = conversationOf(sources.view, sources);
  const config = configForTask(sources.config, sources.view.task);

  return {
    header: buildHeader(sources.view, config),
    brief: linesOfTaskFile(sources.files, TASK_BRIEF_FILE),
    artifacts: buildArtifactsSummary({
      branch: sources.view.task.branch,
      facts: taskFacts(sources.view),
      canvasUrl: sources.view.artifactUrl,
      ticket: sources.view.task.ticket,
      taskDir: sources.taskDir,
      files: sources.files,
      chat: entries,
      runLogLinks: sources.runLogLinks,
      boardLinks: sources.boardLinks,
    }),
    boardsNotice: sources.view.boardsUnpublished ? BOARDS_NOT_PUBLISHED : undefined,
    decisions: decisionLogLines(
      buildDecisionLog(sources.view.task.id, sources.events),
      linesOfTaskFile(sources.files, DECISIONS_FILE)
    ),
    chat: blocks,
    overview: { view: sources.view, config, events: sources.events },
  };
}

/** What the text tabs are drawn from. */
export interface TextTabContent {
  readonly chat: readonly ChatBlock[];
  readonly files: readonly TaskFileLines[];
  readonly logTitle: string;
  readonly logLines: readonly string[];
  readonly toolTimings: readonly ToolTimingRow[];
}

function logTabLines(content: TextTabContent, width: number): StyledLine[] {
  if (content.logLines.length === 0) {
    return [];
  }
  const title = wrapSpans([span(content.logTitle, 'dim')], { width, indent: 0 });

  return [...title, ...wrapLines(content.logLines, width).map(line => plainLine(line))];
}

function shownFileLines(state: Pick<ViewState, 'file' | 'tab'>, files: readonly TaskFileLines[]): readonly string[] {
  const names = files.map(file => file.name);
  const shown = shownFile(state, names);

  return shown === undefined ? [] : linesOfTaskFile(files, shown);
}

/**
 * Lines of the scrollable text of `state.tab`; [] for Overview, Files, the gate, a log with no output and Timing with no
 * matching tool call.
 */
export function textTabLines(
  state: Pick<ViewState, 'file' | 'tab' | 'timingSearch' | 'toolsExpanded'>,
  content: TextTabContent,
  layout: TaskViewLayout
): StyledLine[] {
  switch (state.tab) {
    case 'overview':
    case 'files':
    case 'gate':
      return [];
    case 'chat':
      return chatLines(content.chat, { width: layout.textWidth, expandTools: state.toolsExpanded });
    case 'brief':
      return renderMarkdown(shownFileLines(state, content.files), layout.textWidth);
    case 'context':
      return renderMarkdown(shownFileLines(state, content.files), layout.context.readerWidth);
    case 'log':
      return logTabLines(content, layout.textWidth);
    case 'timing':
      return timingLines(filterToolTimingRows(content.toolTimings, state.timingSearch), layout.textWidth);
  }
}
