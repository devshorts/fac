import { span, type Span } from './styled-text.js';

export interface TabStripLabel {
  readonly id: string;
  readonly label: string;
}

function labelSpan(text: string, selected: boolean, barFocused: boolean): Span {
  if (!selected) {
    return span(text, 'dim');
  }

  return barFocused
    ? span(text, 'ink', { background: 'cyan', bold: true })
    : span(text, 'cyan', { bold: true, underline: true });
}

/**
 * Tab labels padded by one space each side, separated by a dim space. The unselected labels are dim; the selected
 * one is filled (background cyan, ink text, bold) when barFocused, else cyan, bold and underlined.
 */
export function tabStripSpans(cells: readonly TabStripLabel[], active: string, barFocused: boolean): Span[] {
  return cells.flatMap((cell, index) => [
    ...(index === 0 ? [] : [span(' ', 'dim')]),
    labelSpan(` ${cell.label} `, cell.id === active, barFocused),
  ]);
}
