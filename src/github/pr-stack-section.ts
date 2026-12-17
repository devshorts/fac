const SECTION_START = '<!-- fac:stack -->';
const SECTION_END = '<!-- /fac:stack -->';

export interface StackNeighbour {
  taskId: string;
  title: string;
  number: number;
}

export interface StackSectionInput {
  /** title is absent when the parent's state is gone. */
  parent: { id: string; title?: string };
  below?: StackNeighbour;
  above?: StackNeighbour;
}

/** Replaces the text between the markers, or appends the section after a blank line. Other text is kept as is. */
export function withStackSection(body: string, input: StackSectionInput): string {
  const section = stackSection(input);
  const start = body.indexOf(SECTION_START);
  const end = body.indexOf(SECTION_END, start);
  if (start === -1 || end === -1) {
    const text = body.trimEnd();

    return `${text === '' ? '' : `${text}\n\n`}${section}\n`;
  }

  return `${body.slice(0, start)}${section}${body.slice(end + SECTION_END.length)}`;
}

function stackSection({ parent, below, above }: StackSectionInput): string {
  const neighbours = [...neighbourLine('Below', below), ...neighbourLine('Above', above)];

  return [
    SECTION_START,
    '## Stack',
    '',
    `Part of ${parent.id}${parent.title === undefined ? '' : `: ${parent.title}`}`,
    ...(neighbours.length === 0 ? [] : ['', ...neighbours]),
    SECTION_END,
  ].join('\n');
}

function neighbourLine(label: string, neighbour: StackNeighbour | undefined): string[] {
  return neighbour === undefined ? [] : [`- ${label}: #${neighbour.number} (${neighbour.taskId}: ${neighbour.title})`];
}
