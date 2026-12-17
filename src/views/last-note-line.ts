/** The last non-blank line of a task's note, trimmed; undefined when there is none. */
export function lastNoteLine(note: string | undefined): string | undefined {
  return note
    ?.split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .at(-1);
}
