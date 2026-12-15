import { stripVTControlCharacters } from 'node:util';

const TAB_COLUMNS = 4;
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000A-\u001F\u007F-\u009F]/g;

function expandTabs(text: string): string {
  return text.split('\t').reduce((line, piece) => {
    const stop = TAB_COLUMNS - (line.length % TAB_COLUMNS);

    return `${line}${' '.repeat(stop)}${piece}`;
  });
}

/**
 * Text from a repository file as one terminal row: escape sequences and control characters removed, so a file cannot
 * drive the terminal, and tabs expanded, so its length is the columns it takes.
 */
export function terminalText(text: string): string {
  return expandTabs(stripVTControlCharacters(text).replace(CONTROL_CHARACTERS, ''));
}
