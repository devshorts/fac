import type { TaskView } from '../../engine/engine-contracts.js';
import type { GateQuestion } from '../../tasks/gate-questions.js';
import type { TaskArtifacts } from '../../views/task-artifacts.js';
import type { Attention, FailureEvidence } from '../../views/task-attention.js';
import type { DashboardRow } from '../../views/task-order.js';
import type { LineEditorState } from '../line-editor.js';

import { isQueued } from '../../tasks/task-state.js';
import { type ChangeSize, diffTotalsLabel } from '../../views/change-size.js';
import { compactStatusLine, sessionLabel } from '../../views/task-labels.js';
import { lineInputSpans } from '../line-input-spans.js';
import { promptRoute, type PromptRoute } from '../prompt-route.js';
import { renderMarkdown } from '../text/markdown-lines.js';
import { EMPTY_LINE, span, type Span, type StyledLine } from '../text/styled-text.js';
import { cutLines, labelledRow, wrapSpans } from '../text/word-wrap.js';

const LABEL_WIDTH = 10;
const EVIDENCE_INDENT = 2;
const OPTIONS_INDENT = 3;
const BRIEF_HINT = 'enter: open the task; its Brief tab shows the whole brief';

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
  readonly prompt: {
    readonly draft: LineEditorState;
    readonly focused: boolean;
    /** The key that focuses the prompt, named in its hint; undefined when none does. */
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
  readonly queue: Pick<DashboardRow, 'queueMarker' | 'queuePosition'>;
  /** Markdown of the brief's lead paragraph; '' when it has none. */
  readonly briefLead: string;
  readonly width: number;
  /** Rows the pane shows; only the brief's summary is cut to fit them. */
  readonly height: number;
}

function wrapped(spans: readonly Span[], width: number, indent = 0): StyledLine[] {
  return wrapSpans(spans, { width, indent });
}

/** Every line of `spans` indented by `indent` columns. */
function indented(spans: readonly Span[], request: { indent: number; width: number }): StyledLine[] {
  return labelledRow('', spans, { labelWidth: request.indent, width: request.width });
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
      return indentedLines(`Findings in ${evidence.file}`, evidence.lines, width);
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

function questionLines(question: GateQuestion, index: number, width: number): StyledLine[] {
  const pick = question.multiSelect ? ' (pick any)' : '';
  const options = question.options.map(option => option.label).join(' / ');

  return [
    ...wrapped([span(`${index + 1}. ${question.question}${pick}`, 'text')], width, OPTIONS_INDENT),
    ...indented([span(options, 'cyan')], { indent: OPTIONS_INDENT, width }),
  ];
}

function gateHeading(stage: string, width: number): StyledLine[] {
  return heading(`Waiting at the ${stage} gate`, width);
}

function attentionLines(attention: Attention, width: number): StyledLine[] {
  switch (attention.kind) {
    case 'none':
      return [];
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
      return [
        ...gateHeading(attention.stage, width),
        ...wrapped([span(attention.gate.summary, 'text')], width),
        ...attention.gate.questions.flatMap((question, index) => questionLines(question, index, width)),
      ];
    case 'gate-unread':
      return [
        ...gateHeading(attention.stage, width),
        ...(attention.note === undefined ? [] : wrapped([span(attention.note, 'text')], width)),
        ...wrapped([span(attention.problem, 'dim')], width),
      ];
  }
}

const PROMPT_HINTS: Readonly<Record<PromptRoute, string>> = {
  'say-then-resume': 'say what to change, then resume',
  reply: 'reply to the gate',
  say: 'message the running agent',
};

function promptHint(route: PromptRoute, focusKey: string | undefined): string {
  return focusKey === undefined ? PROMPT_HINTS[route] : `${focusKey}: ${PROMPT_HINTS[route]}`;
}

function promptLine(route: PromptRoute, prompt: DetailPaneRequest['prompt'], width: number): StyledLine {
  const placeholder = prompt.focused ? '' : promptHint(route, prompt.focusKey);

  return { spans: lineInputSpans({ text: prompt.draft.text, placeholder, focused: prompt.focused, width }) };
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

function decisionLines(decisions: readonly string[], width: number): StyledLine[] {
  if (decisions.length === 0) {
    return [];
  }

  return [
    ...wrapped([span('Decisions', 'dim')], width),
    ...decisions.flatMap(decision => wrapped([span('+', 'green'), span(` ${decision}`, 'text')], width, 2)),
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

  return queue.queueMarker === undefined ? place : `${place}; ${queue.queueMarker}`;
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

/** Title and reason, the brief's summary cut to the rows the other sections leave, then the closing sections. */
function notStartedLines(request: DetailPaneRequest): StyledLine[] {
  const { briefLead, width, height } = request;
  const title = titleLines(request);
  const closing = closingSections(request);
  if (briefLead === '') {
    return sections(title, ...closing);
  }

  const hint = wrapped([span(BRIEF_HINT, 'dim')], width);
  const rows = height - sections(title, hint, ...closing).length;

  return sections(title, [...cutLines(summaryLines(briefLead, width), { rows, width }), ...hint], ...closing);
}

/** Why it needs you and the prompt, changes, then the closing sections. */
function startedLines(request: DetailPaneRequest): StyledLine[] {
  const { view, width } = request;
  const route = promptRoute(view.task.status);
  const prompt = route === undefined ? [] : [promptLine(route, request.prompt, width)];

  return sections(
    [...attentionLines(request.attention, width), ...prompt],
    labelledRow('changes', changeSpans(request.changeSize), { labelWidth: LABEL_WIDTH, width }),
    ...closingSections(request)
  );
}

/** The pane of a task that has not started says what it is; every other task's says what it needs and has changed. */
export function detailPaneLines(request: DetailPaneRequest): StyledLine[] {
  return isNotStarted(request) ? notStartedLines(request) : startedLines(request);
}
