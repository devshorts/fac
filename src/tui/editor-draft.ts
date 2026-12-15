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

export interface NewTaskDraft {
  title: string;
  brief: string;
}

/** First line is the title (a leading "# " is dropped), the rest is the brief. */
export function parseNewTaskDraft(text: string): NewTaskDraft | undefined {
  const body = parseDraft(text);
  if (body === undefined) {
    return undefined;
  }
  const [first = '', ...rest] = body.split('\n');
  return { title: first.replace(/^#+\s*/, '').trim(), brief: rest.join('\n').trim() };
}
