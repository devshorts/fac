import type { TaskView } from '../../engine/engine-contracts.js';
import type { AgentReply } from '../../views/chat-model.js';
import type { TaskArtifacts } from '../../views/task-artifacts.js';
import type { Attention, FailureEvidence } from '../../views/task-attention.js';
import type { DashboardRow } from '../../views/task-order.js';
import type { LineEditorState } from '../line-editor.js';

import { removeDependencyCommandLine } from '../../engine/tasks/queue/dependency-wait.js';
import { stageHoldSubject } from '../../queue/stage-holds.js';
import { isQueued } from '../../tasks/task-state.js';
import { brainstormNote } from '../../views/brainstorm-text.js';
import { type ChangeSize, diffTotalsLabel } from '../../views/change-size.js';
import { lastNoteLine } from '../../views/last-note-line.js';
import {
  briefFailure,
  compactStatusLine,
  dependencyIdsLabel,
  noChangeEnding,
  sessionLabel,
} from '../../views/task-labels.js';
import { gateHeadingLines } from '../gate-panel/gate-panel-lines.js';
import { lineInputLines, lineInputRowCount } from '../line-input-spans.js';
import { BRIEF_PROMPT_HINT, promptRoute, type PromptRoute } from '../prompt-route.js';
import { inputTextRows } from '../screen-layout.js';
import { settledLines } from '../task-view/overview-cards.js';
import { renderMarkdown } from '../text/markdown-lines.js';
import { EMPTY_LINE, span, type Span, type StyledLine } from '../text/styled-text.js';
import { terminalText } from '../text/terminal-text.js';
import { cutLines, indented, labelledRow, wrapSpans } from '../text/word-wrap.js';

const LABEL_WIDTH = 10;
const EVIDENCE_INDENT = 2;
/** Rows of the brief agent's reply; Chat shows all of it. */
const REPLY_ROWS = 6;

/** The driver facts toggle-internals shows. */
export interface PaneInternals {
  readonly resumeCommand: string | undefined;
  readonly files: readonly string[];
  /** The file the next press of the file action opens. */
  readonly nextFile: string | undefined;
}

export interface DetailPaneRequest {
  readonly view: TaskView;
  readonly attention: Attention;
  /** gatePanelLines of the task; [] without a valid gate. First in the pane, so block line numbers index the pane. */
  readonly gatePanel: readonly StyledLine[];
  readonly prompt: {
    readonly draft: LineEditorState;
    readonly focused: boolean;
    /** The key that does what the prompt's hint says, named in that hint; undefined when none does. */
    readonly focusKey: string | undefined;
  };
  /** undefined: unknown (no worktree, or git failed). */
  readonly changeSize: ChangeSize | undefined;
  readonly decisions: readonly string[];
  readonly artifacts: TaskArtifacts;
  readonly now: Date;
  /** undefined: hidden. */
  readonly internals: PaneInternals | undefined;
  /** The task's place in the queue and why it waits there; empty for a task that is not queued. */
  readonly queue: Pick<DashboardRow, 'waitMarker' | 'queuePosition'>;
  /** The key that opens the task, named in the hint under the brief's summary; undefined when none does. */
  readonly openKey: string | undefined;
  /** Markdown of the brief's lead paragraph; '' when it has none. */
  readonly briefLead: string;
  /** What the brief agent said last; set only for a queued task whose briefChat is idle. */
  readonly briefReply: AgentReply | undefined;
  readonly width: number;
  /** Rows the pane shows; the brief's summary is cut to fit them, and the prompt takes at most half. */
  readonly height: number;
}

/** What the gate and its prompt are drawn from. */
export type GatePaneLinesRequest = Pick<
  DetailPaneRequest,
  'attention' | 'gatePanel' | 'height' | 'prompt' | 'view' | 'width'
>;

export interface DetailPaneLines {
  readonly lines: readonly StyledLine[];
  /** Index of the prompt's last row; undefined when the pane shows no prompt. */
  readonly promptIndex: number | undefined;
}

function wrapped(spans: readonly Span[], width: number, indent = 0): StyledLine[] {
  return wrapSpans(spans, { width, indent });
}

function heading(text: string, width: number): StyledLine[] {
  return wrapped([span(text, 'yellow', { bold: true })], width);
}

function indentedLines(title: string, lines: readonly string[], width: number): StyledLine[] {
  return [
    ...wrapped([span(title, 'dim')], width),
    ...lines.flatMap(line => indented([span(line, 'text')], { indent: EVIDENCE_INDENT, width })),
  ];
}

function evidenceLines(evidence: FailureEvidence, width: number): StyledLine[] {
  switch (evidence.kind) {
    case 'findings':
      return evidence.files.flatMap(({ file, lines }) => indentedLines(`Findings in ${file}`, lines, width));
    case 'conflicts':
      return indentedLines('Conflicting files', evidence.files, width);
    case 'stderr':
      return indentedLines('Last stderr', evidence.lines, width);
    case 'none':
      return [];
  }
}

function loopsText(loops: number): string {
  if (loops === 0) {
    return '';
  }

  return ` after ${loops} ${loops === 1 ? 'loop' : 'loops'}`;
}

function dropCancelledLines(taskId: string, cancelled: readonly string[], width: number): StyledLine[] {
  if (cancelled.length === 0) {
    return [];
  }
  const commands = cancelled.map(id => removeDependencyCommandLine(taskId, id));

  return indentedLines(`To go on without ${cancelled.join(', ')}, run`, commands, width);
}

/** What a running task says about itself, such as what it waits for. */
function runningNoteLines({ task }: TaskView, width: number): StyledLine[] {
  const note = task.status === 'running' ? lastNoteLine(task.note) : undefined;

  return note === undefined ? [] : wrapped([span(note, 'yellow')], width);
}

function attentionLines({ view, attention, gatePanel, width }: GatePaneLinesRequest): readonly StyledLine[] {
  switch (attention.kind) {
    case 'none': {
      const heldNote = brainstormNote(view.task);

      return heldNote === undefined ? runningNoteLines(view, width) : heading(heldNote, width);
    }
    case 'dependencies':
      return [
        ...heading(`Waits for ${dependencyIdsLabel(attention.waitsFor, attention.ended)}`, width),
        ...dropCancelledLines(view.task.id, attention.ended.cancelled, width),
      ];
    case 'held':
      return heading(`Waits for ${stageHoldSubject(attention.hold, attention.stage)}`, width);
    case 'slot':
      return heading('Waits for a free slot', width);
    case 'stale':
      return heading('Stale: no driver is running this task', width);
    case 'stopped': {
      const verb = attention.status === 'blocked' ? 'Blocked' : 'Failed';

      return [
        ...heading(`${verb} at ${attention.stage}${loopsText(attention.loops)}`, width),
        ...wrapped([span(attention.reason, 'text')], width),
        ...evidenceLines(attention.evidence, width),
      ];
    }
    case 'gate':
      return [...gatePanel, ...(attention.gate.questions.length === 0 ? [] : [EMPTY_LINE])];
    case 'gate-unread':
      return [
        ...gateHeadingLines({ stage: attention.stage, width }),
        ...(attention.note === undefined ? [] : wrapped([span(attention.note, 'text')], width)),
        ...wrapped([span(attention.problem, 'dim')], width),
      ];
  }
}

const PROMPT_HINTS: Readonly<Record<PromptRoute, string>> = {
  'say-then-resume': 'say what to change, then resume',
  brainstorm: 'talk with the agent',
  brief: BRIEF_PROMPT_HINT,
  reply: 'reply to the gate and move the task on',
  say: 'message the running agent',
};

function promptHint(route: PromptRoute, focusKey: string | undefined): string {
  return focusKey === undefined ? PROMPT_HINTS[route] : `${focusKey}: ${PROMPT_HINTS[route]}`;
}

/** The focused prompt keeps a hint that says what sending does to the task. */
function focusedHint(route: PromptRoute): string {
  return route === 'brief' || route === 'reply' ? PROMPT_HINTS[route] : '';
}

function promptLines(route: PromptRoute, { prompt, width, height }: GatePaneLinesRequest): StyledLine[] {
  const { draft, focused, focusKey } = prompt;
  const draftRows = lineInputRowCount(draft, width);
  const rows = inputTextRows({ draftRows, paneRows: height, spareRows: height });

  const placeholder = focused ? focusedHint(route) : promptHint(route, focusKey);

  return lineInputLines({ ...draft, placeholder, focused, width, rows });
}

function changeSpans(changeSize: ChangeSize | undefined): Span[] {
  if (changeSize === undefined) {
    return [span('-', 'dim')];
  }
  const { committed, uncommitted } = changeSize;
  if (hasNoChanges(changeSize)) {
    return [span('none', 'dim')];
  }

  const committedSpan =
    committed.files === 0 ? span('nothing committed', 'dim') : span(diffTotalsLabel(committed), 'text');

  if (uncommitted.files === 0) {
    return [committedSpan];
  }

  return [committedSpan, span(` (* ${diffTotalsLabel(uncommitted)} uncommitted)`, 'yellow')];
}

function endingLines(task: TaskView['task'], width: number): StyledLine[] {
  const ending = noChangeEnding(task);

  return ending === undefined ? [] : settledLines(ending, width);
}

function decisionLines(decisions: readonly string[], width: number): StyledLine[] {
  if (decisions.length === 0) {
    return [];
  }

  return [
    ...wrapped([span('Decisions', 'dim')], width),
    ...decisions.flatMap(decision => settledLines(decision, width)),
  ];
}

function artifactLines(artifacts: TaskArtifacts, width: number): StyledLine[] {
  const { pullRequest } = artifacts;

  const prRow =
    pullRequest === undefined
      ? []
      : labelledRow(
          'PR',
          [
            span(`#${pullRequest.number}`, 'cyan', { bold: true, url: pullRequest.url }),
            ...(pullRequest.state === undefined ? [] : [span(` ${pullRequest.state}`, 'text')]),
          ],
          { labelWidth: LABEL_WIDTH, width }
        );

  const others = artifacts.links.filter(link => link.url !== pullRequest?.url);

  const linkRows = others.flatMap(link =>
    wrapped(
      [span(`${link.label}  `, 'dim'), span(link.url, 'code', { underline: true, url: link.url })],
      width,
      EVIDENCE_INDENT
    )
  );

  return [...prRow, ...linkRows];
}

function field(label: string, value: string, width: number): StyledLine[] {
  return labelledRow(label, [span(value, 'text')], { labelWidth: LABEL_WIDTH, width });
}

function filesValue(files: readonly string[], nextFile: string | undefined): string {
  if (files.length === 0) {
    return '-';
  }

  return files.map(file => (file === nextFile ? `[${file}]` : file)).join('  ');
}

function internalLines(view: TaskView, internals: PaneInternals | undefined, width: number): StyledLine[] {
  if (internals === undefined) {
    return [];
  }
  const { task } = view;

  return [
    ...field('branch', task.branch, width),
    ...field('worktree', task.worktree, width),
    ...field('session', sessionLabel(task) ?? '-', width),
    ...field('resume', internals.resumeCommand ?? '-', width),
    ...field('files', filesValue(internals.files, internals.nextFile), width),
  ];
}

/** Joins non-empty sections with one blank line between them. */
function sections(...parts: readonly StyledLine[][]): StyledLine[] {
  return parts.filter(part => part.length > 0).flatMap((part, index) => (index === 0 ? part : [EMPTY_LINE, ...part]));
}

function hasNoChanges({ committed, uncommitted }: ChangeSize): boolean {
  return committed.files === 0 && uncommitted.files === 0;
}

/** No stage has run. `setupDone` alone cannot tell: it stays false in a workflow with no setup command. */
function isNeverSetUp(task: TaskView['task']): boolean {
  return !task.setupDone && task.runs.every(run => run.kind === 'setup');
}

/** Queued, or paused with nothing built. An unknown change size may hide work, so then only a task no stage ran counts. */
function isNotStarted({ view: { task }, changeSize }: DetailPaneRequest): boolean {
  if (isQueued(task)) {
    return true;
  }
  if (task.status !== 'paused') {
    return false;
  }

  return changeSize === undefined ? isNeverSetUp(task) : hasNoChanges(changeSize);
}

/** The place in the queue with what holds the task there, or the pause note. */
function notStartedReason({ view, queue }: DetailPaneRequest): string {
  if (queue.queuePosition === undefined) {
    return view.task.note ?? '';
  }
  const place = `number ${queue.queuePosition} in the queue`;

  return queue.waitMarker === undefined ? place : `${place}; ${queue.waitMarker}`;
}

function titleLines(request: DetailPaneRequest): StyledLine[] {
  const { view, width } = request;
  const reason = notStartedReason(request);

  return [
    ...wrapped([span(view.task.title, 'bright', { bold: true })], width),
    ...(reason === '' ? [] : reason.split('\n').flatMap(line => wrapped([span(line, 'yellow')], width))),
  ];
}

/** The lead paragraph as one line of markdown, so it wraps to the pane and not at the source's line breaks. */
function summaryLines(briefLead: string, width: number): StyledLine[] {
  return renderMarkdown([briefLead.replace(/\s*\n\s*/g, ' ')], width);
}

function briefHint(openKey: string | undefined): string {
  return openKey === undefined
    ? "The task's Brief tab shows the whole brief"
    : `${openKey}: open the task; its Brief tab shows the whole brief`;
}

/** Sections every task ends with: decisions, artifacts, status, internals. */
function closingSections(request: DetailPaneRequest): StyledLine[][] {
  const { view, width } = request;

  return [
    decisionLines(request.decisions, width),
    artifactLines(request.artifacts, width),
    wrapped([span(compactStatusLine(view, request.now), 'dim')], width),
    internalLines(view, request.internals, width),
  ];
}

function replyLines({ persona, text }: AgentReply, width: number): StyledLine[] {
  return [
    ...wrapped([span(`${persona} replied:`, 'dim')], width),
    ...cutLines(renderMarkdown(text.split('\n'), width), { rows: REPLY_ROWS, width }),
  ];
}

/** How the update of the brief goes, or what its agent said last. */
function briefChatLines({ view: { briefChat }, briefReply, width }: DetailPaneRequest): StyledLine[] {
  switch (briefChat?.status) {
    case 'waiting':
      return wrapped([span('Your message waits for the agent that updates the brief.', 'yellow')], width);
    case 'updating':
      return wrapped([span('An agent is updating the brief...', 'yellow')], width);
    case 'failed':
      return [
        ...wrapped([span(terminalText(briefFailure(briefChat) ?? ''), 'red')], width),
        ...wrapped([span('Send a message to try again.', 'dim')], width),
      ];
    case 'idle':
    case undefined:
      return briefReply === undefined ? [] : replyLines(briefReply, width);
  }
}

/** The brief's summary cut to `rows`, then where to read all of it; [] for a brief with no paragraph. */
function briefSummary({ briefLead, width }: DetailPaneRequest, hint: StyledLine[], rows: number): StyledLine[] {
  return briefLead === '' ? [] : [...cutLines(summaryLines(briefLead, width), { rows, width }), ...hint];
}

/**
 * Title and reason, the brief's summary cut to the rows the other sections leave, the conversation about the brief when
 * the task takes messages for it, the prompt, then the closing sections.
 */
function notStartedLines(request: DetailPaneRequest): DetailPaneLines {
  const { view, openKey, width, height } = request;
  const route = promptRoute(view.task);
  const title = titleLines(request);
  const hint = wrapped([span(briefHint(openKey), 'dim')], width);
  const prompt = route === undefined ? [] : promptLines(route, request);
  const chat = route === 'brief' ? [...briefChatLines(request), ...prompt] : prompt;
  const closing = closingSections(request);

  const rows = height - sections(title, hint, chat, ...closing).length;
  const untilPrompt = sections(title, briefSummary(request, hint, rows), chat);

  return {
    lines: sections(untilPrompt, ...closing),
    promptIndex: route === undefined ? undefined : untilPrompt.length - 1,
  };
}

/** Why the task needs you, then the prompt. */
export function attentionAndPromptLines(request: GatePaneLinesRequest): DetailPaneLines {
  const attention = attentionLines(request);
  const route = promptRoute(request.view.task);
  if (route === undefined) {
    return { lines: attention, promptIndex: undefined };
  }
  const lines = [...attention, ...promptLines(route, request)];

  return { lines, promptIndex: lines.length - 1 };
}

/** Why it needed no change, or why it needs you and the prompt; changes, then the closing sections. */
function startedLines(request: DetailPaneRequest): DetailPaneLines {
  const { view, width } = request;
  const needs = attentionAndPromptLines(request);

  const lines = sections(
    endingLines(view.task, width),
    [...needs.lines],
    labelledRow('changes', changeSpans(request.changeSize), { labelWidth: LABEL_WIDTH, width }),
    ...closingSections(request)
  );

  return { lines, promptIndex: needs.promptIndex };
}

/** The pane of a task that has not started says what it is; every other task's says what it needs and has changed. */
export function detailPaneLines(request: DetailPaneRequest): DetailPaneLines {
  return isNotStarted(request) ? notStartedLines(request) : startedLines(request);
}
