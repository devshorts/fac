import type { FactoryConfig } from '../config/schema.js';
import type { TaskView } from '../engine/engine-contracts.js';
import { configForTask } from '../engine/task-workflow.js';
import type { AgentChatItem } from '../runners/runner.js';
import { BOARDS_NOT_PUBLISHED } from '../tasks/gate-questions.js';
import type { InboxEvent, RunRecord, TaskState } from '../tasks/task-state.js';
import type { ViewTab } from './task-view-state.js';
import { gateKeyFile, sessionLabel, sizeDetailLabel, stagePersona, statusLabel, waitingLabel } from '../views/task-labels.js';

/** What the agent said during one run, parsed from its log. */
export interface RunChat {
  readonly run: RunRecord;
  readonly items: readonly AgentChatItem[];
}

export type YouEventType = 'message' | 'reply' | 'approve';

export type ChatEntry =
  | {
      readonly kind: 'you';
      readonly type: YouEventType;
      readonly at: string;
      readonly stage: string | undefined;
      readonly text: string | undefined;
    }
  | {
      readonly kind: 'agent';
      readonly runId: string;
      readonly at: string;
      readonly stage: string;
      readonly persona: string;
      readonly item: AgentChatItem;
    };

/** normal: body text. dim: tool calls. you/agent: entry headers. */
export type LineTone = 'normal' | 'dim' | 'you' | 'agent';

export interface StyledLine {
  readonly text: string;
  readonly tone: LineTone;
}

export interface Artifact {
  readonly label: string;
  readonly url: string;
}

export interface TaskFileText {
  readonly name: string;
  readonly lines: readonly string[];
}

/** Everything the task view is built from; read by the caller, so this module stays pure. */
export interface TaskViewSources {
  readonly view: TaskView;
  readonly config: Pick<FactoryConfig, 'workflow' | 'personas'>;
  /** Task files in tab order with their lines. */
  readonly files: readonly TaskFileText[];
  readonly events: readonly InboxEvent[];
  readonly runChats: readonly RunChat[];
  /** Columns available for text; chat lines wrap to this. */
  readonly width: number;
}

export interface TaskViewHeader {
  /** `<id>  <title>` */
  readonly title: string;
  /** `stage <stage>  size <size detail>  status <status>  persona <persona> (<runner>)` */
  readonly facts: string;
  /** `session <name> (<id>)` of the latest agent session; undefined before one exists. */
  readonly session: string | undefined;
  readonly waiting: string | undefined;
}

export interface TaskViewModel {
  readonly header: TaskViewHeader;
  readonly briefPreview: readonly string[];
  readonly artifacts: readonly Artifact[];
  /** BOARDS_NOT_PUBLISHED when the current gate has unpublished design boards. */
  readonly boardsNotice: string | undefined;
  readonly decisions: readonly string[];
  readonly liveChat: readonly StyledLine[];
  readonly chat: readonly StyledLine[];
}

const BRIEF_PREVIEW_LINES = 3;
const LIVE_CHAT_ENTRIES = 4;
const BODY_INDENT = '  ';
const DECISIONS_FILE = 'decisions.md';

/** `YYYY-MM-DD HH:MM` of an ISO timestamp (UTC, as stored). */
export function formatTime(at: string): string {
  return at.slice(0, 16).replace('T', ' ');
}

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim().length > 0)?.trim() ?? '';
}

function wrapLine(line: string, width: number): string[] {
  const parts: string[] = [];
  let rest = line;
  while (rest.length > width) {
    const space = rest.lastIndexOf(' ', width);
    const cut = space > 0 ? space : width;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(space > 0 ? cut + 1 : cut);
  }
  return [...parts, rest];
}

/** Word-wraps each line to `width` columns; words longer than the width are cut. */
export function wrapLines(lines: readonly string[], width: number): string[] {
  const columns = Math.max(width, 1);
  return lines.flatMap((line) => wrapLine(line, columns));
}

function stageAt(runs: readonly RunRecord[], at: string): string | undefined {
  return runs.filter((run) => run.startedAt <= at).at(-1)?.stage;
}

function youEntries(events: readonly InboxEvent[], runs: readonly RunRecord[]): ChatEntry[] {
  return events.flatMap((event): ChatEntry[] => {
    switch (event.type) {
      case 'approve':
        return [{ kind: 'you', type: 'approve', at: event.at, stage: event.stage, text: undefined }];
      case 'reply':
        return [{ kind: 'you', type: 'reply', at: event.at, stage: event.stage, text: event.text }];
      case 'message':
        return [{ kind: 'you', type: 'message', at: event.at, stage: stageAt(runs, event.at), text: event.text }];
      default:
        return [];
    }
  });
}

function agentEntries(runChat: RunChat): ChatEntry[] {
  const { run } = runChat;
  return runChat.items.map((item) => ({
    kind: 'agent',
    runId: run.runId,
    at: run.startedAt,
    stage: run.stage,
    persona: run.persona ?? run.stage,
    item,
  }));
}

/**
 * Your messages, replies and approvals plus every agent turn, oldest first. Agent items carry their run's
 * start time, so a message sent during a run sorts after that run's items.
 */
export function buildChat(events: readonly InboxEvent[], runChats: readonly RunChat[]): ChatEntry[] {
  const runs = runChats.map((runChat) => runChat.run).toSorted((a, b) => a.startedAt.localeCompare(b.startedAt));
  const entries = [...youEntries(events, runs), ...runChats.flatMap(agentEntries)];
  return entries.toSorted((a, b) => a.at.localeCompare(b.at));
}

const YOU_VERBS: Record<YouEventType, string> = { approve: 'approved', reply: 'replied at', message: 'said at' };

function youHeader(entry: Extract<ChatEntry, { kind: 'you' }>): string {
  return `you ${YOU_VERBS[entry.type]} ${entry.stage ?? '-'}  ${formatTime(entry.at)}`;
}

function bodyLines(text: string, width: number): StyledLine[] {
  return wrapLines(text.split('\n'), width - BODY_INDENT.length).map((line) => ({
    text: `${BODY_INDENT}${line}`,
    tone: 'normal',
  }));
}

function agentItemLines(item: AgentChatItem, width: number): StyledLine[] {
  if (item.kind === 'tool') {
    return [{ text: `${BODY_INDENT}tool: ${item.text}`, tone: 'dim' }];
  }
  return bodyLines(item.text, width);
}

function entryGroupKey(entry: ChatEntry, index: number): string {
  return entry.kind === 'agent' ? `run:${entry.runId}` : `you:${index}`;
}

/** The Chat tab: a header per event and per run, indented bodies, dim tool calls, blank lines between groups. */
export function chatLines(entries: readonly ChatEntry[], width: number): StyledLine[] {
  const lines: StyledLine[] = [];
  entries.forEach((entry, index) => {
    const previous = entries[index - 1];
    const sameGroup = previous !== undefined && entryGroupKey(previous, index - 1) === entryGroupKey(entry, index);
    if (!sameGroup) {
      if (lines.length > 0) lines.push({ text: '', tone: 'normal' });
      lines.push(
        entry.kind === 'you'
          ? { text: youHeader(entry), tone: 'you' }
          : { text: `${entry.persona} (${entry.stage})  ${formatTime(entry.at)}`, tone: 'agent' },
      );
    }
    if (entry.kind === 'agent') {
      lines.push(...agentItemLines(entry.item, width));
    } else if (entry.text !== undefined) {
      lines.push(...bodyLines(entry.text, width));
    }
  });
  return lines;
}

function liveChatLine(entry: ChatEntry): StyledLine {
  if (entry.kind === 'you') {
    const text = entry.text === undefined ? `${YOU_VERBS[entry.type]} ${entry.stage ?? '-'}` : firstLine(entry.text);
    return { text: `you: ${text}`, tone: 'you' };
  }
  if (entry.item.kind === 'tool') {
    return { text: `${entry.persona} tool: ${entry.item.text}`, tone: 'dim' };
  }
  return { text: `${entry.persona}: ${firstLine(entry.item.text)}`, tone: 'normal' };
}

/** The last `count` chat entries, one line each, for the Overview. */
export function liveChatLines(entries: readonly ChatEntry[], count: number): StyledLine[] {
  return entries.slice(-count).map(liveChatLine);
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

function sessionText(task: Pick<TaskState, 'id' | 'runs'>): string | undefined {
  const label = sessionLabel(task);
  return label === undefined ? undefined : `session ${label}`;
}

function buildHeader(sources: TaskViewSources): TaskViewHeader {
  const { view, config } = sources;
  const { task } = view;
  const taskConfig = configForTask(config, task);
  const persona = stagePersona(taskConfig, task.stage);
  const personaText = persona === undefined ? '' : `  persona ${persona.persona} (${persona.runner})`;
  return {
    title: `${task.id}  ${task.title}`,
    facts: `stage ${task.stage}  size ${sizeDetailLabel(view)}  status ${statusLabel(view)}${personaText}`,
    session: sessionText(task),
    waiting: waitingLabel(view, gateKeyFile(taskConfig, task.stage)),
  };
}

function fileLines(files: readonly TaskFileText[], name: string): readonly string[] {
  return files.find((file) => file.name === name)?.lines ?? [];
}

function artifactSources(files: readonly TaskFileText[], chat: readonly ChatEntry[]) {
  const fromFiles = files.map((file) => ({ source: file.name, text: file.lines.join('\n') }));
  const fromAgents = chat.flatMap((entry) =>
    entry.kind === 'agent' && entry.item.kind === 'text' ? [{ source: `${entry.persona} reply`, text: entry.item.text }] : [],
  );
  return [...fromFiles, ...fromAgents];
}

/** The canvas link recorded by `fac artifact`; any https:// URL, so it skips the line filters of findArtifacts. */
function recordedArtifacts(view: Pick<TaskView, 'artifactUrl'>): Artifact[] {
  return view.artifactUrl === undefined ? [] : [{ label: 'design canvas', url: view.artifactUrl }];
}

/** Assembles the Overview and Chat content of the task view. */
export function buildTaskViewModel(sources: TaskViewSources): TaskViewModel {
  const chat = buildChat(sources.events, sources.runChats);
  return {
    header: buildHeader(sources),
    briefPreview: fileLines(sources.files, 'brief.md')
      .filter((line) => line.trim().length > 0)
      .slice(0, BRIEF_PREVIEW_LINES),
    artifacts: dedupeArtifacts([...recordedArtifacts(sources.view), ...findArtifacts(artifactSources(sources.files, chat))]),
    boardsNotice: sources.view.boardsUnpublished ? BOARDS_NOT_PUBLISHED : undefined,
    decisions: buildDecisions(sources.events, fileLines(sources.files, DECISIONS_FILE)),
    liveChat: liveChatLines(chat, LIVE_CHAT_ENTRIES),
    chat: chatLines(chat, sources.width),
  };
}

/** What the text tabs (everything but Overview) are drawn from. */
export interface TextTabContent {
  readonly chat: readonly StyledLine[];
  readonly files: readonly TaskFileText[];
  readonly logTitle: string;
  readonly logLines: readonly string[];
}

function plainLines(lines: readonly string[], width: number): StyledLine[] {
  return wrapLines(lines, width).map((text) => ({ text, tone: 'normal' }));
}

/** The lines a text tab scrolls through; [] for Overview and for a log with no output. */
export function textTabLines(tab: ViewTab, content: TextTabContent, width: number): StyledLine[] {
  switch (tab.kind) {
    case 'overview':
      return [];
    case 'chat':
      return [...content.chat];
    case 'brief':
      return plainLines(fileLines(content.files, 'brief.md'), width);
    case 'file':
      return plainLines(fileLines(content.files, tab.name), width);
    case 'log':
      return content.logLines.length === 0
        ? []
        : [{ text: content.logTitle, tone: 'dim' }, ...plainLines(content.logLines, width)];
  }
}
