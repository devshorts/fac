import type { StyledLine } from '../tui/text/styled-text.js';

import { requiredValue } from './required-value.js';

/** The line at `index`, counted from the end when negative; throws when there is none. */
export function lineAt(lines: readonly StyledLine[], index: number): StyledLine {
  return requiredValue(lines.at(index), `line ${index} of ${lines.length}`);
}
