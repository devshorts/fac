import type { ToolCallParser } from '../runners/runner.js';

import { formatToolDuration } from './duration-label.js';

/** Durations of the finished calls each raw line started, by raw line index. */
function durationsByLine(raws: readonly string[], parser: ToolCallParser): Map<number, number[]> {
  raws.forEach(raw => {
    parser.add(raw);
  });

  const byLine = new Map<number, number[]>();

  for (const { line, durationMs } of parser.calls()) {
    if (durationMs !== undefined) {
      byLine.set(line, [...(byLine.get(line) ?? []), durationMs]);
    }
  }

  return byLine;
}

/**
 * Formats each raw line and appends " (<d>[, <d>...])" to the line of each raw that started a finished call. The
 * result is aligned to `raws` by position; hidden lines stay undefined.
 */
export function withToolDurations(input: {
  readonly raws: readonly string[];
  readonly format: (raw: string) => string | undefined;
  readonly parser: ToolCallParser | undefined;
}): (string | undefined)[] {
  const durations =
    input.parser === undefined ? new Map<number, number[]>() : durationsByLine(input.raws, input.parser);

  return input.raws.map((raw, index) => {
    const formatted = input.format(raw);
    const timed = durations.get(index);

    return formatted === undefined || timed === undefined
      ? formatted
      : `${formatted} (${timed.map(formatToolDuration).join(', ')})`;
  });
}
