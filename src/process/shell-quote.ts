/** Each word POSIX single-quoted, joined by ' ', so `sh` reads them back as the same argv. */
export function shellQuoteWords(words: readonly string[]): string {
  return words.map((word) => `'${word.replaceAll("'", "'\\''")}'`).join(' ');
}
