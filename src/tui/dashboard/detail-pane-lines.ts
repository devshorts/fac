import type { TaskView } from '../../engine/engine-contracts.js';
import type { GateQuestion } from '../../tasks/gate-questions.js';
import { diffTotalsLabel, type ChangeSize } from '../../views/change-size.js';
import type { Attention, FailureEvidence } from '../../views/task-attention.js';
import type { TaskArtifacts } from '../../views/task-artifacts.js';
import { compactStatusLine, sessionLabel } from '../../views/task-labels.js';
import { visibleInputText, type LineEditorState } from '../line-editor.js';
import { EMPTY_LINE, span, type Span, type StyledLine } from '../text/styled-text.js';
import { labelledRow, wrapSpans } from '../text/word-wrap.js';
import { promptRoute, type PromptRoute } from './prompt-route.js';

const LABEL_WIDTH = 10;
const EVIDENCE_INDENT = 2;
const OPTIONS_INDENT = 3;
const PROMPT_MARK = '> ';

/** The driver facts the i key shows. */
export interface PaneInternals {
  readonly resumeCommand: string | undefined;
  readonly files: readonly string[];
  /** The file the next f press opens. */
  readonly nextFile: string | undefined;
}

export interface DetailPaneRequest {
  readonly view: TaskView;
  readonly attention: Attention;
  readonly prompt: { readonly draft: LineEditorState; readonly focused: boolean };
  /** undefined: unknown (no worktree, or git failed). */
  readonly changeSize: ChangeSize | undefined;
  readonly decisions: readonly string[];
  readonly artifacts: TaskArtifacts;
  readonly now: Date;
  /** undefined: hidden. */
  readonly internals: PaneInternals | undefined;
  readonly width: number;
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
    ...lines.flatMap((line) => indented([span(line, 'text')], { indent: EVIDENCE_INDENT, width })),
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
  if (loops === 0) return '';
  return ` after ${loops} ${loops === 1 ? 'loop' : 'loops'}`;
}

function questionLines(question: GateQuestion, index: number, width: number): StyledLine[] {
  const pick = question.multiSelect ? ' (pick any)' : '';
  const options = question.options.map((option) => option.label).join(' / ');
  return [
    ...wrapped([span(`${index + 1}. ${question.question}${pick}`, 'text')], width, OPTIONS_INDENT),
    ...indented([span(options, 'cyan')], { indent: OPTIONS_INDENT, width }),
  ];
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
        ...heading(`Waiting at the ${attention.stage} gate`, width),
        ...wrapped([span(attention.gate.summary, 'text')], width),
        ...attention.gate.questions.flatMap((question, index) => questionLines(question, index, width)),
      ];
    case 'gate-unread':
      return [
        ...heading(`Waiting at the ${attention.stage} gate`, width),
        ...(attention.note === undefined ? [] : wrapped([span(attention.note, 'text')], width)),
        ...wrapped([span(attention.problem, 'dim')], width),
      ];
  }
}

const PROMPT_HINTS: Readonly<Record<PromptRoute, string>> = {
  'say-then-resume': 'm: say what to change, then resume',
  reply: 'm: reply to the gate',
  say: 'm: message the running agent',
};

function promptLine(route: PromptRoute, prompt: DetailPaneRequest['prompt'], width: number): StyledLine {
  const room = Math.max(width - PROMPT_MARK.length, 0);
  const mark = span(PROMPT_MARK, 'cyan', { bold: prompt.focused });
  if (!prompt.focused) {
    const text = prompt.draft.text.length > 0 ? visibleInputText(prompt.draft.text, room + 1) : PROMPT_HINTS[route].slice(0, room);
    return { spans: [mark, span(text, prompt.draft.text.length > 0 ? 'text' : 'dim')] };
  }
  return { spans: [mark, span(visibleInputText(prompt.draft.text, room), 'text'), span(' ', 'ink', { background: 'cyan' })] };
}

function changeSpans(changeSize: ChangeSize | undefined): Span[] {
  if (changeSize === undefined) return [span('-', 'dim')];
  const { committed, uncommitted } = changeSize;
  if (committed.files === 0 && uncommitted.files === 0) return [span('none', 'dim')];
  const committedSpan = committed.files === 0 ? span('nothing committed', 'dim') : span(diffTotalsLabel(committed), 'text');
  if (uncommitted.files === 0) return [committedSpan];
  return [committedSpan, span(` (* ${diffTotalsLabel(uncommitted)} uncommitted)`, 'yellow')];
}

function decisionLines(decisions: readonly string[], width: number): StyledLine[] {
  if (decisions.length === 0) return [];
  return [
    ...wrapped([span('Decisions', 'dim')], width),
    ...decisions.flatMap((decision) => wrapped([span('+', 'green'), span(` ${decision}`, 'text')], width, 2)),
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
          { labelWidth: LABEL_WIDTH, width },
        );
  const others = artifacts.links.filter((link) => link.url !== pullRequest?.url);
  const linkRows = others.flatMap((link) =>
    wrapped([span(`${link.label}  `, 'dim'), span(link.url, 'code', { underline: true, url: link.url })], width, EVIDENCE_INDENT),
  );
  return [...prRow, ...linkRows];
}

function field(label: string, value: string, width: number): StyledLine[] {
  return labelledRow(label, [span(value, 'text')], { labelWidth: LABEL_WIDTH, width });
}

function filesValue(files: readonly string[], nextFile: string | undefined): string {
  if (files.length === 0) return '-';
  return files.map((file) => (file === nextFile ? `[${file}]` : file)).join('  ');
}

function internalLines(view: TaskView, internals: PaneInternals | undefined, width: number): StyledLine[] {
  if (internals === undefined) return [];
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
  return parts.filter((part) => part.length > 0).flatMap((part, index) => (index === 0 ? part : [EMPTY_LINE, ...part]));
}

/** Sections in order: why it needs you and the prompt, changes, decisions, artifacts, status, internals. */
export function detailPaneLines(request: DetailPaneRequest): StyledLine[] {
  const { view, width } = request;
  const route = promptRoute(view.task.status);
  const prompt = route === undefined ? [] : [promptLine(route, request.prompt, width)];
  return sections(
    [...attentionLines(request.attention, width), ...prompt],
    labelledRow('changes', changeSpans(request.changeSize), { labelWidth: LABEL_WIDTH, width }),
    decisionLines(request.decisions, width),
    artifactLines(request.artifacts, width),
    wrapped([span(compactStatusLine(view, request.now), 'dim')], width),
    internalLines(view, request.internals, width),
  );
}
