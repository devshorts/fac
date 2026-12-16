/** The first non-blank line of `text`, trimmed; '' when there is none. */
export function firstLine(text: string): string {
  return (
    text
      .split('\n')
      .find(line => line.trim().length > 0)
      ?.trim() ?? ''
  );
}
