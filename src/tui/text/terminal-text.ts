import { stripVTControlCharacters } from 'node:util';

const TAB_COLUMNS = 4;
const CONTROL_CHARACTERS = /(?!\t)\p{Cc}/gu;

function expandTabs(text: string): string {
  return text.split('\t').reduce((line, piece) => {
    const stop = TAB_COLUMNS - (line.length % TAB_COLUMNS);

    return `${line}${' '.repeat(stop)}${piece}`;
  });
}

/**
 * Text from a repository file as one terminal row: escape sequences and control characters removed, so a file cannot
 * drive the terminal, and tabs replaced by spaces. The tab stops count characters; `displayWidth` gives the columns the
 * text takes.
 */
export function terminalText(text: string): string {
  return expandTabs(stripVTControlCharacters(text).replace(CONTROL_CHARACTERS, ''));
}
