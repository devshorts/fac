import type { StyledLine } from '../tui/text/styled-text.js';

import { requiredValue } from './required-value.js';

/** A negative `index` counts from the end. */
export function lineAt(lines: readonly StyledLine[], index: number): StyledLine {
  return requiredValue(lines.at(index), `line ${index} of ${lines.length}`);
}
