import type { SizeCap } from '../../../config/schema.js';

interface Measure {
  key: 'maxFiles' | 'maxLines';
  /** Starts the line of the file that states the size. */
  lineName: string;
  unit: string;
}

interface CappedMeasure extends Measure {
  max: number;
}

interface PlannedMeasure extends CappedMeasure {
  /** undefined when the file states no readable number. */
  planned: number | undefined;
}

const MEASURES: readonly Measure[] = [
  { key: 'maxFiles', lineName: 'PLANNED_FILES', unit: 'production files' },
  { key: 'maxLines', lineName: 'PLANNED_LINES', unit: 'production lines' },
];

/** The gate note when the planned size is over the cap and nothing proposes a split; else undefined. */
export function sizeCapNote(input: {
  cap: SizeCap;
  /** Content of a task-folder file; undefined when it does not exist. */
  readFile: (name: string) => string | undefined;
}): string | undefined {
  const { cap, readFile } = input;
  const content = readFile(cap.file) ?? '';
  const measures = cappedMeasures(cap).map(measure => ({ ...measure, planned: plannedNumber(content, measure) }));

  const isOver = measures.some(({ planned, max }) => planned === undefined || planned > max);
  if (!isOver || proposesSplit(cap, readFile)) {
    return undefined;
  }

  return [
    `The planned size is ${measures.map(plannedText).join(' and ')}; the cap is ${capText(measures)}.`,
    ...unreadableSentences(cap.file, measures),
    'Approving continues with the task as it is; reply to ask for a split or a smaller plan.',
  ].join(' ');
}

/** Lines of the prompt section that gives the format and the cap. `file` is absolute. */
export function plannedSizeLines(cap: SizeCap, file: string): string[] {
  const measures = cappedMeasures(cap);

  return [
    `State the planned size in ${file}. Write each of these alone on its own line, with one whole number for <n>:`,
    '',
    ...measures.map(({ lineName, unit }) => `- \`${lineName}: <n>\` (${unit}, without specs and test fixtures)`),
    '',
    `The cap is ${capText(measures)}. A missing or unreadable number, such as "about 300" or "1,200", counts as`,
    'over the cap. Over the cap, the task stops for a person, whatever signal you end with.',
    ...splitLines(cap),
  ];
}

function splitLines({ splitFiles }: SizeCap): string[] {
  return splitFiles === undefined ? [] : [`It goes on when you propose a split by writing ${splitFiles.join(' or ')}.`];
}

function cappedMeasures(cap: SizeCap): CappedMeasure[] {
  return MEASURES.flatMap(measure => {
    const max = cap[measure.key];

    return max === undefined ? [] : [{ ...measure, max }];
  });
}

/** The largest number the file states, so a small number elsewhere in the file cannot hide a large one. */
function plannedNumber(content: string, { lineName }: Measure): number | undefined {
  const line = new RegExp(`^[ \\t>*_\`-]*${lineName}:[ \\t*_\`]*(\\d+)[ \\t*_\`]*$`, 'gim');
  const numbers = [...content.matchAll(line)].map(match => Number(match[1]));

  return numbers.length === 0 ? undefined : Math.max(...numbers);
}

function proposesSplit({ splitFiles = [] }: SizeCap, readFile: (name: string) => string | undefined): boolean {
  return splitFiles.some(name => (readFile(name) ?? '').trim() !== '');
}

function plannedText({ planned, unit }: PlannedMeasure): string {
  return planned === undefined ? `an unknown number of ${unit}` : `${planned} ${unit}`;
}

function capText(measures: readonly CappedMeasure[]): string {
  return measures.map(({ max, unit }) => `${max} ${unit}`).join(' and ');
}

function unreadableSentences(file: string, measures: readonly PlannedMeasure[]): string[] {
  const names = measures.filter(({ planned }) => planned === undefined).map(({ lineName }) => lineName);

  return names.length === 0
    ? []
    : [`${file} has no readable ${names.join(' or ')} line, which counts as over the cap.`];
}
