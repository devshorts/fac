import type { HighlightedOption } from './gate-panel-state.js';

import {
  classifyPreview,
  type GateOption,
  type GateQuestion,
  type GateQuestions,
  RECOMMENDED_SUFFIX,
  withoutRecommended,
} from '../../tasks/gate-questions.js';
import { safeLinkUrl } from '../terminal/terminal-hyperlink.js';
import { EMPTY_LINE, span, type Span, spansWidth, type StyledLine } from '../text/styled-text.js';
import { terminalText } from '../text/terminal-text.js';
import { labelledRow, wrapSpans } from '../text/word-wrap.js';

const OPTION_INDENT = 3;
const OPTION_MARKER = ' > ';
const DESCRIPTION_INDENT = 5;
const HINT_GAP = '  ';

/**
 * The lines one option owns, in file order. Blocks are contiguous: the first starts at line 0 and owns the heading
 * and summary, and the first option of each question owns the question's text.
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
  /** undefined while the panel does not have the keys. */
  readonly highlight: HighlightedOption | undefined;
  /** The key that focuses the panel, named in the heading; undefined when it has the focus or no key is bound. */
  readonly focusKey: string | undefined;
  /** Columns. */
  readonly width: number;
}

/** An option of a question or its final "Other", before it is placed in the panel. */
interface PanelOption {
  readonly label: readonly Span[];
  readonly details: readonly StyledLine[];
}

/** The rows of a gate.json string, safe to draw. */
function textRows(text: string): string[] {
  return text.split('\n').map(terminalText);
}

function indented(spans: readonly Span[], request: { indent: number; width: number }): StyledLine[] {
  return labelledRow('', spans, { labelWidth: request.indent, width: request.width });
}

/** `Waiting at the <stage> gate`, then the focus hint when it fits on the heading's last row. */
export function gateHeadingLines(
  request: Pick<GatePanelRequest, 'focusKey' | 'width'> & { stage: string }
): StyledLine[] {
  const { stage, focusKey, width } = request;
  const heading = span(`Waiting at the ${terminalText(stage)} gate`, 'yellow', { bold: true });
  const rows = wrapSpans([heading], { width, indent: 0 });
  const hint = focusKey === undefined ? [] : [span(`${HINT_GAP}${focusKey}: focus the gate`, 'dim')];

  return rows.map((row, index) => {
    const hinted = [...row.spans, ...hint];

    return index === rows.length - 1 && spansWidth(hinted) <= width ? { spans: hinted } : row;
  });
}

/** Wrapped rows keep the line's own indentation, which wrapSpans alone can break inside of. */
function previewLine(line: string, width: number): StyledLine[] {
  const text = line.trimStart();
  const indent = DESCRIPTION_INDENT + line.length - text.length;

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
    : indented([span(url, 'code', { underline: true, url })], { indent: DESCRIPTION_INDENT, width });
}

function optionLabel(label: string): Span[] {
  const name = withoutRecommended(label);
  const text = span(textRows(name).join(' '), 'bright');

  return name === label ? [text] : [text, span(RECOMMENDED_SUFFIX, 'green')];
}

function filePanelOption(option: GateOption, width: number): PanelOption {
  const description = textRows(option.description).flatMap(row =>
    indented([span(row, 'text')], { indent: DESCRIPTION_INDENT, width })
  );

  return {
    label: optionLabel(option.label),
    details: [...description, ...(option.preview === undefined ? [] : previewLines(option.preview, width))],
  };
}

const OTHER_OPTION: PanelOption = { label: [span('Other', 'bright'), span(': your own answer', 'dim')], details: [] };

function labelLines(label: readonly Span[], request: { highlighted: boolean; width: number }): StyledLine[] {
  const { highlighted, width } = request;
  if (!highlighted) {
    return indented(label, { indent: OPTION_INDENT, width });
  }
  const filled = label.map(piece => span(piece.text, 'ink', { background: 'cyan' }));
  const [first, ...rest] = indented(filled, { indent: OPTION_INDENT, width });

  return first === undefined ? [] : [{ spans: [span(OPTION_MARKER, 'cyan'), ...first.spans.slice(1)] }, ...rest];
}

/** A blank row, the question and how many options it takes. */
function questionLines(question: GateQuestion, number: number, width: number): StyledLine[] {
  const [first = '', ...rest] = textRows(question.question);
  const style = { bold: true };

  return [
    EMPTY_LINE,
    ...wrapSpans([span(`${number}. ${first}`, 'bright', style)], { width, indent: OPTION_INDENT }),
    ...rest.flatMap(row => indented([span(row, 'bright', style)], { indent: OPTION_INDENT, width })),
    ...indented([span(question.multiSelect ? 'pick any' : 'pick one', 'dim')], { indent: OPTION_INDENT, width }),
  ];
}

/** The heading, the summary and every question with all its options. */
export function gatePanelLines(request: GatePanelRequest): GatePanelLines {
  const { gate, highlight, focusKey, width } = request;

  const lines: StyledLine[] = [
    ...gateHeadingLines({ stage: gate.stage, focusKey, width }),
    ...textRows(gate.summary).flatMap(row => wrapSpans([span(row, 'text')], { width, indent: 0 })),
  ];

  const blocks: OptionBlock[] = [];

  gate.questions.forEach((question, questionIndex) => {
    lines.push(...questionLines(question, questionIndex + 1, width));
    const options = [...question.options.map(option => filePanelOption(option, width)), OTHER_OPTION];

    options.forEach(({ label, details }, optionIndex) => {
      const highlighted = highlight?.question === questionIndex && highlight.option === optionIndex;
      const labelLine = lines.length;
      lines.push(...labelLines(label, { highlighted, width }), ...details);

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
