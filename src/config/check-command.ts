/** Key of the workflow var that holds the repo's check command. */
export const CHECK_VAR = 'check';

/**
 * Characters that make a check segment unsafe or unmatchable as an exact claude rule.
 * `&` is checked after splitting on `&&`, so it catches a lone `&` and `&&&`.
 * `*` is a claude rule wildcard; `\` allows line continuation and escapes.
 * `\t` inside a segment may not match an exact rule after claude's own whitespace handling.
 */
export const CHECK_COMMAND_FORBIDDEN: readonly string[] = [
  '|',
  ';',
  '&',
  '>',
  '<',
  '$',
  '`',
  '(',
  ')',
  '*',
  '\\',
  '\n',
  '\r',
  '\t',
];

export type CheckCommandParse = { ok: false; reason: string } | { ok: true; segments: readonly string[] };

function segmentProblem(segment: string): string | undefined {
  if (segment.length === 0) {
    return 'has an empty command next to &&';
  }
  const forbidden = CHECK_COMMAND_FORBIDDEN.find(c => segment.includes(c));
  if (forbidden === undefined) {
    return undefined;
  }

  return (
    `contains ${JSON.stringify(forbidden)}; join plain commands with && and move pipes, redirects and ` +
    'substitutions into a script, such as a package.json script'
  );
}

/**
 * Splits a check command on `&&` into trimmed segments. Rejects a blank command, an empty segment
 * (leading, trailing or doubled `&&`), and any segment containing a CHECK_COMMAND_FORBIDDEN character.
 * The reason names the first offending segment's problem and never includes "vars.check".
 */
export function parseCheckCommand(command: string): CheckCommandParse {
  if (command.trim().length === 0) {
    return { ok: false, reason: 'is empty' };
  }

  const segments = command.split('&&').map(segment => segment.trim());

  for (const segment of segments) {
    const reason = segmentProblem(segment);
    if (reason !== undefined) {
      return { ok: false, reason };
    }
  }

  return { ok: true, segments };
}

/**
 * vars.check trimmed, or undefined when the key is absent or the value is blank.
 * FAC_VAR_CHECK keeps the raw value; the two differ only in outer whitespace, which is not part of
 * any `&&` subcommand, so the reviewer may run the raw value.
 */
export function checkCommandOf(vars: Readonly<Record<string, string>>): string | undefined {
  const value = vars[CHECK_VAR]?.trim();

  return value === undefined || value.length === 0 ? undefined : value;
}
