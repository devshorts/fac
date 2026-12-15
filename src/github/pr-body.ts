/** UTF-16 code units, as GitHub counts them; GitHub rejects bodies over 65,536. */
export const PR_BODY_MAX_CHARS = 60_000;
export const PR_BODY_TRUNCATION_NOTE = "_This description was cut to fit GitHub's size limit._";

const SECTION_SEPARATOR = '\n\n';
const ARTIFACTS_HEADING = '## Artifacts';

export interface PrBodyInput {
  /** e.g. "T-027" */
  taskId: string;
  /** Repo-relative, '/'-separated, e.g. ".factory/tasks/T-027" */
  taskFolder: string;
  /** Trailing whitespace is trimmed. Empty prose drops the section. */
  prose: string;
  /** Already de-duplicated, in order. */
  artifactUrls: readonly string[];
}

/**
 * The non-empty sections [prose, artifacts, closing] joined by a blank line, at most PR_BODY_MAX_CHARS long.
 * The closing line always survives; artifact links come next, and the prose is cut to whatever room is left.
 */
export function buildPrBody(input: PrBodyInput): string {
  const closing = `Task ${input.taskId}: the full plan lives in the task folder, ${input.taskFolder}/.`;
  const proseRoom = PR_BODY_TRUNCATION_NOTE.length + SECTION_SEPARATOR.length;
  const artifacts = artifactsSection(input.artifactUrls, PR_BODY_MAX_CHARS - closing.length - proseRoom);

  const tail = [artifacts, closing].filter(section => section !== '').join(SECTION_SEPARATOR);
  const prose = input.prose.trimEnd();
  if (prose === '') {
    return tail;
  }

  const budget = PR_BODY_MAX_CHARS - tail.length - SECTION_SEPARATOR.length;

  return `${capText(prose, { maxChars: budget, note: PR_BODY_TRUNCATION_NOTE })}${SECTION_SEPARATOR}${tail}`;
}

/** The Artifacts heading and one bullet per url, keeping urls in order while the section, plus a separator on each
 * side, fits in room. '' when no url is kept. */
function artifactsSection(urls: readonly string[], room: number): string {
  const lines = [ARTIFACTS_HEADING, ''];
  let length = ARTIFACTS_HEADING.length + 1 + 2 * SECTION_SEPARATOR.length;

  for (const url of urls) {
    const line = `- ${url}`;
    if (length + 1 + line.length > room) {
      break;
    }
    lines.push(line);
    length += 1 + line.length;
  }

  return lines.length === 2 ? '' : lines.join('\n');
}

/**
 * text unchanged when it fits; else the longest prefix that ends on a grapheme boundary, trailing whitespace
 * trimmed, followed by a blank line and note, all within maxChars. Throws RangeError when maxChars cannot hold the
 * note and its separator.
 */
export function capText(text: string, input: { maxChars: number; note: string }): string {
  if (text.length <= input.maxChars) {
    return text;
  }

  const suffix = `${SECTION_SEPARATOR}${input.note}`;
  if (input.maxChars < suffix.length) {
    throw new RangeError(`${input.maxChars} characters cannot hold the truncation note`);
  }

  return `${graphemePrefix(text, input.maxChars - suffix.length).trimEnd()}${suffix}`;
}

function graphemePrefix(text: string, maxChars: number): string {
  let end = 0;

  for (const { index, segment } of new Intl.Segmenter().segment(text)) {
    if (index + segment.length > maxChars) {
      break;
    }
    end = index + segment.length;
  }

  return text.slice(0, end);
}
