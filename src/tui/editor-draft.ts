const COMMENT_PREFIX = '<!-- fac:';

export function draftTemplate(instruction: string, body = ''): string {
  return `${body}\n${COMMENT_PREFIX} ${instruction} Lines like this one are removed. -->\n`;
}

function stripComments(text: string): string {
  return text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith(COMMENT_PREFIX))
    .join('\n')
    .trim();
}

/** The text the user wrote, or undefined when they left it empty (cancel). */
export function parseDraft(text: string): string | undefined {
  const body = stripComments(text);
  return body.length > 0 ? body : undefined;
}
