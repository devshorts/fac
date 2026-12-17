import {
  classifyPreview,
  type GateOption,
  type GateQuestion,
  type GateQuestions,
  RECOMMENDED_SUFFIX,
  withoutRecommended,
} from '../../tasks/gate-questions.js';
import { type BoardLink, boardLinkLabel } from '../../views/gate-boards.js';
import { isEmptyDraft } from '../line-editor.js';
import { lineInputLines } from '../line-input-spans.js';
import { safeLinkUrl } from '../terminal/terminal-hyperlink.js';
import { EMPTY_LINE, span, type Span, spansWidth, type StyledLine } from '../text/styled-text.js';
import { terminalText } from '../text/terminal-text.js';
import { clipSpans, indented, labelledRow, wrapSpans } from '../text/word-wrap.js';
import {
  type AnsweredCount,
  answeredCount,
  type GatePanelFocus,
  type GatePanelState,
  type HighlightedOption,
  isAnswered,
  picksOf,
  type QuestionPicks,
  sendsOwnText,
} from './gate-panel-state.js';

const QUESTION_INDENT = 3;
const HIGHLIGHT_MARKER = ' > ';
/** The highlight, the mark and a space; descriptions and previews start under the label. */
const OPTION_INDENT = 7;
const COUNT_GAP = '  ';
const BOARD_GAP = '  ';
const OWN_TEXT_PLACEHOLDER = 'your own answer';

/**
 * The lines one option owns, in file order. Blocks are contiguous: the first starts at line 0 and owns the heading,
 * note, summary and board links, and the first option of each question owns the question's text.
 */
export interface OptionBlock extends HighlightedOption {
  /** First line, inclusive. */
  readonly start: number;
  /** Line after the last, exclusive. */
  readonly end: number;
  /** The line with the option's label. */
  readonly labelLine: number;
}

export interface GatePanelLines {
  readonly lines: readonly StyledLine[];
  /** [] for a gate with no questions. */
  readonly blocks: readonly OptionBlock[];
}

export interface GatePanelRequest {
  readonly gate: GateQuestions;
  /** Why fac holds the gate, shown under the heading. */
  readonly note?: string | undefined;
  /** Where the gate's design boards can be seen, shown under the summary. */
  readonly boards?: readonly BoardLink[];
  /** Its highlight shows unless `focus` is 'none'. */
  readonly state: GatePanelState;
  readonly focus: GatePanelFocus;
  /** Columns. */
  readonly width: number;
}

/** An option of a question or its final "Other", before it is placed in the panel. */
interface PanelOption {
  /** The option is part of the answer. */
  readonly picked: boolean;
  readonly label: readonly Span[];
  readonly details: readonly StyledLine[];
}

/** The rows of a gate.json string, safe to draw. */
function textRows(text: string): string[] {
  return text.split('\n').map(terminalText);
}

/** `Waiting at the <stage> gate`, then the count, on a row of its own when it does not fit on the heading's last one. */
export function gateHeadingLines(request: {
  readonly stage: string;
  /** Absent for a gate that cannot be read. */
  readonly count?: AnsweredCount | undefined;
  /** Columns. */
  readonly width: number;
}): StyledLine[] {
  const { stage, count, width } = request;
  const heading = span(`Waiting at the ${terminalText(stage)} gate`, 'yellow', { bold: true });
  const rows = wrapSpans([heading], { width, indent: 0 });
  if (count === undefined || count.total === 0) {
    return rows;
  }
  const text = `${count.answered} of ${count.total} answered`;
  const counted = [...(rows.at(-1)?.spans ?? []), span(`${COUNT_GAP}${text}`, 'text')];

  return spansWidth(counted) <= width
    ? [...rows.slice(0, -1), { spans: counted }]
    : [...rows, ...wrapSpans([span(text, 'text')], { width, indent: 0 })];
}

/** Wrapped rows keep the line's own indentation, which wrapSpans alone can break inside of. */
function previewLine(line: string, width: number): StyledLine[] {
  const text = line.trimStart();
  const indent = OPTION_INDENT + line.length - text.length;

  return indented([span(text, 'code')], { indent, width });
}

function previewLines(preview: string, width: number): StyledLine[] {
  const classified = classifyPreview(preview);
  if (classified.kind === 'text') {
    return classified.lines.flatMap(line => previewLine(terminalText(line), width));
  }
  const url = safeLinkUrl(classified.url);

  return url === undefined
    ? previewLine(terminalText(classified.url), width)
    : indented([span(url, 'code', { underline: true, url })], { indent: OPTION_INDENT, width });
}

function boardLine(link: BoardLink, width: number): StyledLine[] {
  const url = safeLinkUrl(link.url);

  const target = url === undefined ? span(terminalText(link.url), 'code') : span(url, 'code', { underline: true, url });

  return wrapSpans([span(`${boardLinkLabel(link)}${BOARD_GAP}`, 'dim'), target], { width, indent: 0 });
}

function optionLabel(label: string): Span[] {
  const name = withoutRecommended(label);
  const text = span(textRows(name).join(' '), 'bright');

  return name === label ? [text] : [text, span(RECOMMENDED_SUFFIX, 'green')];
}

function filePanelOption(option: GateOption, request: { picked: boolean; width: number }): PanelOption {
  const { picked, width } = request;

  const description = textRows(option.description).flatMap(row =>
    indented([span(row, 'text')], { indent: OPTION_INDENT, width })
  );

  return {
    picked,
    label: optionLabel(option.label),
    details: [...description, ...(option.preview === undefined ? [] : previewLines(option.preview, width))],
  };
}

function ownTextOption(question: GateQuestion, picks: QuestionPicks): PanelOption {
  const text = isEmptyDraft(picks.other)
    ? span(`: ${OWN_TEXT_PLACEHOLDER}`, 'dim')
    : span(`: ${terminalText(picks.other.text)}`, 'text');

  return { picked: sendsOwnText(question, picks), label: [span('Other', 'bright'), text], details: [] };
}

function panelOptions(question: GateQuestion, picks: QuestionPicks, width: number): PanelOption[] {
  return [
    ...question.options.map((option, index) =>
      filePanelOption(option, { picked: picks.options.includes(index), width })
    ),
    ownTextOption(question, picks),
  ];
}

function markOf(question: GateQuestion, picked: boolean): string {
  if (question.multiSelect) {
    return picked ? '[x]' : '[ ]';
  }

  return picked ? '(x)' : '( )';
}

function labelLines(
  { label, picked }: PanelOption,
  request: { mark: string; highlighted: boolean; width: number }
): StyledLine[] {
  const { mark, highlighted, width } = request;
  if (!highlighted) {
    const labelTone = picked ? 'green' : 'dim';

    return labelledRow(`${' '.repeat(QUESTION_INDENT)}${mark}`, label, { labelWidth: OPTION_INDENT, width, labelTone });
  }
  const filled = label.map(piece => span(piece.text, 'ink', { background: 'cyan' }));

  return labelledRow(`${HIGHLIGHT_MARKER}${mark}`, filled, { labelWidth: OPTION_INDENT, width, labelTone: 'cyan' });
}

/** The highlighted "Other" while the person types in it: one row that shows the end of the text. */
function ownTextInputLine(text: string, request: { mark: string; width: number }): StyledLine {
  const { mark, width } = request;

  const [input] = lineInputLines({
    text: terminalText(text),
    placeholder: OWN_TEXT_PLACEHOLDER,
    focused: true,
    width: width - OPTION_INDENT,
    rows: 1,
  });

  return { spans: clipSpans([span(`${HIGHLIGHT_MARKER}${mark} `, 'cyan'), ...(input?.spans ?? [])], width) };
}

/** A blank row, the question, how many options it takes and whether it is answered. */
function questionLines(
  question: GateQuestion,
  request: { number: number; picks: QuestionPicks; width: number }
): StyledLine[] {
  const { number, picks, width } = request;
  const [first = '', ...rest] = textRows(question.question);
  const style = { bold: true };

  const state = [
    span(question.multiSelect ? 'pick any, ' : 'pick one, ', 'dim'),
    isAnswered(question, picks) ? span('answered', 'green') : span('not answered', 'yellow'),
  ];

  return [
    EMPTY_LINE,
    ...wrapSpans([span(`${number}. ${first}`, 'bright', style)], { width, indent: QUESTION_INDENT }),
    ...rest.flatMap(row => indented([span(row, 'bright', style)], { indent: QUESTION_INDENT, width })),
    ...indented(state, { indent: QUESTION_INDENT, width }),
  ];
}

/** The heading, the note, the summary, the links to the boards and every question with all its options. */
export function gatePanelLines(request: GatePanelRequest): GatePanelLines {
  const { gate, note, boards = [], state, focus, width } = request;
  const highlight = focus === 'none' ? undefined : state.highlight;

  const lines: StyledLine[] = [
    ...gateHeadingLines({ stage: gate.stage, count: answeredCount(gate, state), width }),
    ...[...(note === undefined ? [] : textRows(note)), ...textRows(gate.summary)].flatMap(row =>
      wrapSpans([span(row, 'text')], { width, indent: 0 })
    ),
    ...boards.flatMap(link => boardLine(link, width)),
  ];

  const blocks: OptionBlock[] = [];

  gate.questions.forEach((question, questionIndex) => {
    const picks = picksOf(state, questionIndex);
    lines.push(...questionLines(question, { number: questionIndex + 1, picks, width }));

    panelOptions(question, picks, width).forEach((option, optionIndex) => {
      const highlighted = highlight?.question === questionIndex && highlight.option === optionIndex;
      const mark = markOf(question, option.picked);
      const labelLine = lines.length;

      if (highlighted && focus === 'typing') {
        lines.push(ownTextInputLine(picks.other.text, { mark, width }));
      } else {
        lines.push(...labelLines(option, { mark, highlighted, width }), ...option.details);
      }

      blocks.push({
        question: questionIndex,
        option: optionIndex,
        start: blocks.at(-1)?.end ?? 0,
        end: lines.length,
        labelLine,
      });
    });
  });

  return { lines, blocks };
}
