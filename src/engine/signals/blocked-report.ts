/** Starts the line with which a failing command or an agent's final message stops the task for a person. */
export const BLOCKED_PREFIX = 'BLOCKED:';

const REPORT = new RegExp(`^([*_\`]*)${BLOCKED_PREFIX}(.*)$`);
const OUTER_EMPHASIS = /^[*_`]+|[*_`]+$/g;

export function blockedLine(reason: string): string {
  return `${BLOCKED_PREFIX} ${reason}`;
}

function reasonOf(line: string): string | undefined {
  const match = REPORT.exec(line.trimEnd());
  if (match === null) {
    return undefined;
  }
  const [, emphasis = '', text = ''] = match;
  const reason = (emphasis === '' ? text : text.replace(OUTER_EMPHASIS, '')).trim();

  return reason === '' ? undefined : reason;
}

/** The reason of the last line that starts with BLOCKED_PREFIX and gives one, without markdown emphasis around it. */
export function parseBlockedReason(lines: readonly string[]): string | undefined {
  return lines.map(reasonOf).findLast(reason => reason !== undefined);
}
