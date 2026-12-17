/** The present texts as paragraphs; undefined when there are none. */
export function joinTexts(texts: readonly (string | undefined)[]): string | undefined {
  const present = texts.filter(text => text !== undefined);

  return present.length === 0 ? undefined : present.join('\n\n');
}
