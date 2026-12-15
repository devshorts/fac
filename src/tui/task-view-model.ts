import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { FactoryConfig } from '../config/schema.js';
import type { TaskView } from '../engine/engine-contracts.js';
import type { InboxEvent } from '../tasks/task-state.js';
import { stagePersona } from '../views/task-labels.js';
import { chatLines } from './chat-lines.js';
import { buildChat, foldChat, thinkingPersona, type ChatBlock, type ChatEntry, type RunChat } from './chat-model.js';
import { renderMarkdown } from './markdown-lines.js';
import { findPullRequest, type PullRequestRef } from './pull-request-ref.js';
import type { OverviewLayout, TaskViewLayout } from './screen-layout.js';
import { plainLine, span, type Span, type StyledLine } from './styled-text.js';
import { buildHeader, type TaskViewHeader } from './task-view-header.js';
import type { ViewState } from './task-view-state.js';
import { safeLinkUrl } from './terminal-hyperlink.js';
import { wrapLines, wrapSpans } from './word-wrap.js';

export interface Artifact {
  readonly label: string;
  readonly url: string;
}

export interface ArtifactsSummary {
  readonly pullRequest: PullRequestRef | undefined;
  readonly branch: string;
  /** Task files named design*.md, each with a file:// url. */
  readonly designFiles: readonly Artifact[];
  /** Selectable links in display order: the PR url first (when found), then claude.ai artifact links. c/o act on these. */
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
  readonly decisions: readonly string[];
  readonly chat: readonly ChatBlock[];
  /** `<persona> (<runner>)` of the current stage; undefined for command stages. */
  readonly stagePersona: string | undefined;
}

const BRIEF_FILE = 'brief.md';
const DECISIONS_FILE = 'decisions.md';
const DESIGN_FILE = /^design.*\.md$/;
const LABEL_WIDTH = 8;

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim().length > 0)?.trim() ?? '';
}

const URL_PATTERN = /https?:\/\/[^\s<>()[\]"'`]+/g;
const ARTIFACT_URL = /^https:\/\/claude\.ai\/(code\/)?artifact\//;
const PULL_REQUEST_URL = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/;

function cleanUrl(raw: string): string {
  return raw.replace(/[.,;:!?]+$/, '');
}

function labelBefore(line: string, index: number): string {
  return line
    .slice(0, index)
    .replace(/^[\s#>*-]+/, '')
    .replace(/[\s:*-]+$/, '');
}

function lineArtifacts(line: string, source: string): Artifact[] {
  return [...line.matchAll(URL_PATTERN)].flatMap((match): Artifact[] => {
    const url = cleanUrl(match[0]);
    if (PULL_REQUEST_URL.test(url)) return [{ label: 'pull request', url }];
    if (!ARTIFACT_URL.test(url)) return [];
    const label = labelBefore(line, match.index);
    return [{ label: label.length > 0 ? label : source, url }];
  });
}

/** claude.ai artifact links and GitHub pull request links, first mention wins. */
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
  /** Absolute task folder, for design file urls. */
  taskDir: string;
  files: readonly TaskFileText[];
  agentTexts: readonly { source: string; text: string }[];
  runLogLinks: readonly string[];
}): ArtifactsSummary {
  const fileSources = request.files.map((file) => ({ source: file.name, text: file.lines.join('\n') }));
  const texts = [...fileSources, ...request.agentTexts].map((source) => source.text);
  const pullRequest = findPullRequest([...texts, ...request.runLogLinks]);
  const others = findArtifacts([...fileSources, ...request.agentTexts]).filter((artifact) => !PULL_REQUEST_URL.test(artifact.url));
  const prLink: Artifact[] = pullRequest === undefined ? [] : [{ label: 'pull request', url: pullRequest.url }];
  return {
    pullRequest,
    branch: request.branch,
    designFiles: designFileArtifacts(request.taskDir, request.files),
    links: [...prLink, ...others],
  };
}

function labelSpan(label: string): Span {
  return span(label.padEnd(LABEL_WIDTH), 'dim');
}

function linkSpan(text: string, url: string): Span {
  return span(text, 'code', { underline: true, url });
}

function pullRequestSpans(pullRequest: PullRequestRef): Span[] {
  const state = pullRequest.state === undefined ? [] : [span(` ${pullRequest.state}`, 'text')];
  return [labelSpan('PR'), span(`#${pullRequest.number}`, 'cyan', { bold: true, url: pullRequest.url }), ...state];
}

interface ArtifactRow {
  readonly spans: readonly Span[];
  /** Index into ArtifactsSummary.links when the row is selectable. */
  readonly link: number | undefined;
}

function artifactRows(summary: ArtifactsSummary): ArtifactRow[] {
  const prRow: ArtifactRow[] = summary.pullRequest === undefined ? [] : [{ spans: pullRequestSpans(summary.pullRequest), link: 0 }];
  const branchRow: ArtifactRow = { spans: [labelSpan('branch'), span(summary.branch, 'text')], link: undefined };
  const designRows = summary.designFiles.map((file) => ({ spans: [labelSpan('design'), linkSpan(file.label, file.url)], link: undefined }));
  const linkRows = summary.links.flatMap((artifact, index): ArtifactRow[] =>
    summary.pullRequest !== undefined && index === 0
      ? []
      : [{ spans: [span(`${artifact.label}  `, 'dim'), linkSpan(artifact.url, artifact.url)], link: index }],
  );
  if (prRow.length === 0 && designRows.length === 0 && linkRows.length === 0) {
    return [branchRow, { spans: [span('No links yet.', 'dim')], link: undefined }];
  }
  return [...prRow, branchRow, ...designRows, ...linkRows];
}

/** The Artifacts card body: PR, branch, design files, then other links, each wrapped to `width`. */
export function artifactLines(summary: ArtifactsSummary, width: number): ArtifactLines {
  const lines: StyledLine[] = [];
  const selectableRows: number[] = [];
  for (const row of artifactRows(summary)) {
    if (row.link !== undefined) selectableRows[row.link] = lines.length;
    lines.push(...wrapSpans(row.spans, { width, indent: LABEL_WIDTH }));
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

function stagePersonaText(sources: TaskViewSources): string | undefined {
  const persona = stagePersona(sources.config, sources.view.task.stage);
  return persona === undefined ? undefined : `${persona.persona} (${persona.runner})`;
}

/** Assembles everything the task view shows except the per-width rendering. */
export function buildTaskViewModel(sources: TaskViewSources): TaskViewModel {
  const entries = buildChat(sources.events, sources.runChats);
  return {
    header: buildHeader(sources.view, sources.config),
    brief: fileLines(sources.files, BRIEF_FILE),
    artifacts: buildArtifactsSummary({
      branch: sources.view.task.branch,
      taskDir: sources.taskDir,
      files: sources.files,
      agentTexts: agentTexts(entries),
      runLogLinks: sources.runLogLinks,
    }),
    decisions: buildDecisions(sources.events, fileLines(sources.files, DECISIONS_FILE)),
    chat: foldChat(entries, thinkingPersona(sources.view)),
    stagePersona: stagePersonaText(sources),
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

export function overviewCards(model: TaskViewModel, layout: OverviewLayout): OverviewCards {
  const said = model.chat.filter((block) => block.kind !== 'thinking');
  return {
    brief: orEmpty(renderMarkdown(model.brief, layout.briefWidth), 'No brief.md yet.'),
    artifacts: artifactLines(model.artifacts, layout.artifactsWidth),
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
      return renderMarkdown(fileLines(content.files, BRIEF_FILE), layout.textWidth);
    case 'files':
      return renderMarkdown(content.files[state.file]?.lines ?? [], layout.files.readerWidth);
    case 'log':
      return logTabLines(content, layout.textWidth);
  }
}
