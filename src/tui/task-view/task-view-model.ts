import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { FactoryConfig } from '../../config/schema.js';
import type { TaskView } from '../../engine/engine-contracts.js';
import { configForTask } from '../../engine/task-workflow.js';
import { BOARDS_NOT_PUBLISHED } from '../../tasks/gate-questions.js';
import { TASK_BRIEF_FILE } from '../../tasks/task-brief.js';
import type { InboxEvent } from '../../tasks/task-state.js';
import { sessionLabel, sizeDetailLabel, stagePersona } from '../../views/task-labels.js';
import type { OverviewLayout, TaskViewLayout } from '../screen-layout.js';
import { safeLinkUrl } from '../terminal/terminal-hyperlink.js';
import { renderMarkdown } from '../text/markdown-lines.js';
import { plainLine, span, type Span, type StyledLine } from '../text/styled-text.js';
import { scanUrls } from '../text/url-scan.js';
import { labelledRow, wrapLines, wrapSpans } from '../text/word-wrap.js';
import { chatLines } from './chat-lines.js';
import { buildChat, foldChat, thinkingPersona, type ChatBlock, type ChatEntry, type RunChat } from './chat-model.js';
import { findPullRequest, type PullRequestRef } from './pull-request-ref.js';
import { buildHeader, type TaskViewHeader } from './task-view-header.js';
import type { ViewState } from './task-view-state.js';

export interface Artifact {
  readonly label: string;
  readonly url: string;
}

/** A labelled task fact the Artifacts card shows after the links. */
export interface TaskFact {
  readonly label: string;
  readonly value: string;
}

export interface ArtifactsSummary {
  readonly pullRequest: PullRequestRef | undefined;
  readonly branch: string;
  /** The size with its source, then the latest agent session once one exists. */
  readonly facts: readonly TaskFact[];
  /** Task files named design*.md, each with a file:// url. */
  readonly designFiles: readonly Artifact[];
  /**
   * Selectable links in display order: the PR url first (when found), then the design canvas recorded by
   * `fac artifact`, then claude.ai artifact links. c/o act on these.
   */
  readonly links: readonly Artifact[];
}

/** The Artifacts card body; `selectableRows[i]` is the row of links[i]. */
export interface ArtifactLines {
  readonly lines: readonly StyledLine[];
  readonly selectableRows: readonly number[];
}

export interface TaskFileText {
  readonly name: string;
  readonly lines: readonly string[];
}

/** Everything the task view is built from; read by the caller, so this module stays pure. */
export interface TaskViewSources {
  readonly view: TaskView;
  readonly config: Pick<FactoryConfig, 'workflow' | 'personas'>;
  readonly files: readonly TaskFileText[];
  readonly events: readonly InboxEvent[];
  readonly runChats: readonly RunChat[];
  /** From RunLogLinkScanner.read. */
  readonly runLogLinks: readonly string[];
  /** The task folder, for design file urls. */
  readonly taskDir: string;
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
  /** `<persona> (<runner>)` of the current stage; undefined for command stages. */
  readonly stagePersona: string | undefined;
}

const DECISIONS_FILE = 'decisions.md';
const DESIGN_FILE = /^design.*\.md$/;
const LABEL_WIDTH = 8;

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim().length > 0)?.trim() ?? '';
}

const ARTIFACT_URL = /^https:\/\/claude\.ai\/(code\/)?artifact\//;

function labelBefore(line: string, index: number): string {
  return line
    .slice(0, index)
    .replace(/^[\s#>*-]+/, '')
    .replace(/[\s:*-]+$/, '');
}

function lineArtifacts(line: string, source: string): Artifact[] {
  return scanUrls(line).flatMap(({ url, index }): Artifact[] => {
    if (!ARTIFACT_URL.test(url)) return [];
    const label = labelBefore(line, index);
    return [{ label: label.length > 0 ? label : source, url }];
  });
}

/** claude.ai artifact links, first mention wins. */
export function findArtifacts(sources: readonly { source: string; text: string }[]): Artifact[] {
  return dedupeArtifacts(sources.flatMap(({ source, text }) => text.split('\n').flatMap((line) => lineArtifacts(line, source))));
}

/** First occurrence of each URL wins; order preserved. */
export function dedupeArtifacts(artifacts: readonly Artifact[]): Artifact[] {
  const seen = new Set<string>();
  return artifacts.filter((artifact) => !seen.has(artifact.url) && seen.add(artifact.url));
}

const DECISION_LINE = /^\s*[-*]\s+(.+\([^)]+\))\s*$/;

/** Approvals and gate replies from the inbox, oldest first, then the `- <decision> (<who>)` lines of decisions.md. */
export function buildDecisions(events: readonly InboxEvent[], decisionsLines: readonly string[]): string[] {
  const fromInbox = events.flatMap((event) => {
    if (event.type === 'approve') return [`Approved ${event.stage} (you)`];
    if (event.type === 'reply') return [`Replied at ${event.stage}: ${firstLine(event.text)} (you)`];
    return [];
  });
  const recorded = decisionsLines.flatMap((line) => {
    const match = DECISION_LINE.exec(line);
    return match?.[1] === undefined ? [] : [match[1]];
  });
  return [...fromInbox, ...recorded];
}

function designFileArtifacts(taskDir: string, files: readonly TaskFileText[]): Artifact[] {
  return files.flatMap((file) => {
    if (!DESIGN_FILE.test(file.name)) return [];
    const url = safeLinkUrl(pathToFileURL(path.join(taskDir, file.name)).href);
    return url === undefined ? [] : [{ label: file.name, url }];
  });
}

export function buildArtifactsSummary(request: {
  branch: string;
  facts: readonly TaskFact[];
  /** The canvas link recorded by `fac artifact`; any https:// URL, so it skips the line filters of findArtifacts. */
  canvasUrl: string | undefined;
  /** Absolute task folder, for design file urls. */
  taskDir: string;
  files: readonly TaskFileText[];
  agentTexts: readonly { source: string; text: string }[];
  runLogLinks: readonly string[];
}): ArtifactsSummary {
  const fileSources = request.files.map((file) => ({ source: file.name, text: file.lines.join('\n') }));
  const texts = [...fileSources, ...request.agentTexts].map((source) => source.text);
  const pullRequest = findPullRequest([...texts, ...request.runLogLinks]);
  const canvas: Artifact[] = request.canvasUrl === undefined ? [] : [{ label: 'design canvas', url: request.canvasUrl }];
  const others = dedupeArtifacts([...canvas, ...findArtifacts([...fileSources, ...request.agentTexts])]);
  const prLink: Artifact[] = pullRequest === undefined ? [] : [{ label: 'pull request', url: pullRequest.url }];
  return {
    pullRequest,
    branch: request.branch,
    facts: request.facts,
    designFiles: designFileArtifacts(request.taskDir, request.files),
    links: [...prLink, ...others],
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
  const prRow: ArtifactRow[] = pullRequest === undefined ? [] : [{ label: 'PR', value: pullRequestSpans(pullRequest), link: 0 }];
  const branchRow: ArtifactRow = { label: 'branch', value: [span(summary.branch, 'text')], link: undefined };
  const designRows = summary.designFiles.map((file) => ({ label: 'design', value: [linkSpan(file.label, file.url)], link: undefined }));
  const linkRows = summary.links.flatMap((artifact, index): ArtifactRow[] =>
    pullRequest !== undefined && index === 0
      ? []
      : [{ value: [span(`${artifact.label}  `, 'dim'), linkSpan(artifact.url, artifact.url)], link: index }],
  );
  const factRows = summary.facts.map((fact) => ({ label: fact.label, value: [span(fact.value, 'text')], link: undefined }));
  if (prRow.length === 0 && designRows.length === 0 && linkRows.length === 0) {
    return [branchRow, { value: [span('No links yet.', 'dim')], link: undefined }, ...factRows];
  }
  return [...prRow, branchRow, ...designRows, ...linkRows, ...factRows];
}

function artifactRowLines(row: ArtifactRow, width: number): StyledLine[] {
  if (row.label === undefined) return wrapSpans(row.value, { width, indent: LABEL_WIDTH });
  return labelledRow(row.label, row.value, { labelWidth: LABEL_WIDTH, width });
}

/** The Artifacts card body: PR, branch, design files, other links, then the task facts, each wrapped to `width`. */
export function artifactLines(summary: ArtifactsSummary, width: number): ArtifactLines {
  const lines: StyledLine[] = [];
  const selectableRows: number[] = [];
  for (const row of artifactRows(summary)) {
    if (row.link !== undefined) selectableRows[row.link] = lines.length;
    lines.push(...artifactRowLines(row, width));
  }
  return { lines, selectableRows };
}

function fileLines(files: readonly TaskFileText[], name: string): readonly string[] {
  return files.find((file) => file.name === name)?.lines ?? [];
}

function agentTexts(chat: readonly ChatEntry[]): { source: string; text: string }[] {
  return chat.flatMap((entry) =>
    entry.kind === 'agent' && entry.item.kind === 'text' ? [{ source: `${entry.persona} reply`, text: entry.item.text }] : [],
  );
}

function taskFacts(view: TaskView): TaskFact[] {
  const session = sessionLabel(view.task);
  const sessionFact = session === undefined ? [] : [{ label: 'session', value: session }];
  return [{ label: 'size', value: sizeDetailLabel(view) }, ...sessionFact];
}

function stagePersonaText(config: TaskViewSources['config'], stage: string): string | undefined {
  const persona = stagePersona(config, stage);
  return persona === undefined ? undefined : `${persona.persona} (${persona.runner})`;
}

/** Assembles everything the task view shows except the per-width rendering. */
export function buildTaskViewModel(sources: TaskViewSources): TaskViewModel {
  const entries = buildChat(sources.events, sources.runChats);
  const config = configForTask(sources.config, sources.view.task);
  return {
    header: buildHeader(sources.view, config),
    brief: fileLines(sources.files, TASK_BRIEF_FILE),
    artifacts: buildArtifactsSummary({
      branch: sources.view.task.branch,
      facts: taskFacts(sources.view),
      canvasUrl: sources.view.artifactUrl,
      taskDir: sources.taskDir,
      files: sources.files,
      agentTexts: agentTexts(entries),
      runLogLinks: sources.runLogLinks,
    }),
    boardsNotice: sources.view.boardsUnpublished ? BOARDS_NOT_PUBLISHED : undefined,
    decisions: buildDecisions(sources.events, fileLines(sources.files, DECISIONS_FILE)),
    chat: foldChat(entries, thinkingPersona(sources.view)),
    stagePersona: stagePersonaText(config, sources.view.task.stage),
  };
}

/** The Overview card bodies, built once per render. */
export interface OverviewCards {
  readonly brief: readonly StyledLine[];
  readonly artifacts: ArtifactLines;
  readonly decisions: readonly StyledLine[];
  readonly liveChat: readonly StyledLine[];
}

function orEmpty(lines: readonly StyledLine[], emptyText: string): readonly StyledLine[] {
  return lines.length === 0 ? [plainLine(emptyText, 'dim')] : lines;
}

function decisionLines(decisions: readonly string[], width: number): StyledLine[] {
  return decisions.flatMap((decision) => wrapSpans([span('+', 'green'), span(` ${decision}`, 'text')], { width, indent: 2 }));
}

/** `artifacts`: artifactLines at the card width, computed once by the caller, which also sizes the layout from it. */
export function overviewCards(model: TaskViewModel, layout: OverviewLayout, artifacts: ArtifactLines): OverviewCards {
  const said = model.chat.filter((block) => block.kind !== 'thinking');
  return {
    brief: orEmpty(renderMarkdown(model.brief, layout.briefWidth), 'No brief.md yet.'),
    artifacts,
    decisions: orEmpty(decisionLines(model.decisions, layout.fullWidth), 'None yet.'),
    liveChat: orEmpty(chatLines(said, { width: layout.fullWidth, expandTools: false, dividers: false }), 'Nothing said yet.'),
  };
}

/** What the text tabs are drawn from. */
export interface TextTabContent {
  readonly chat: readonly ChatBlock[];
  readonly files: readonly TaskFileText[];
  readonly logTitle: string;
  readonly logLines: readonly string[];
}

function logTabLines(content: TextTabContent, width: number): StyledLine[] {
  if (content.logLines.length === 0) return [];
  const title = wrapSpans([span(content.logTitle, 'dim')], { width, indent: 0 });
  return [...title, ...wrapLines(content.logLines, width).map((line) => plainLine(line))];
}

/** Lines of the scrollable text of `state.tab`; [] for Overview and for a log with no output. */
export function textTabLines(
  state: Pick<ViewState, 'tab' | 'file' | 'toolsExpanded'>,
  content: TextTabContent,
  layout: TaskViewLayout,
): StyledLine[] {
  switch (state.tab) {
    case 'overview':
      return [];
    case 'chat':
      return chatLines(content.chat, { width: layout.textWidth, expandTools: state.toolsExpanded, dividers: true });
    case 'brief':
      return renderMarkdown(fileLines(content.files, TASK_BRIEF_FILE), layout.textWidth);
    case 'files':
      return renderMarkdown(content.files[state.file]?.lines ?? [], layout.files.readerWidth);
    case 'log':
      return logTabLines(content, layout.textWidth);
  }
}
