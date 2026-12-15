const LINE_BREAK_RUN = /[^\S\r\n]*[\r\n]\s*/g;

/** Each run of line breaks (\n, \r\n or \r), with the whitespace around it, becomes one space. */
export function onOneLine(text: string): string {
  return text.replace(LINE_BREAK_RUN, ' ');
}
