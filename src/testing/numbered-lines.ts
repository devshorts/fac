/** `count` lines of `word` and a two-digit number from 01, so a frame shows which of them are on screen. */
export function numberedLines(count: number, word: string): string[] {
  return Array.from({ length: count }, (_, index) => `${word} ${String(index + 1).padStart(2, '0')}`);
}
