import type { Token, Tokens } from 'marked';

function isHeading(token: Token): token is Tokens.Heading {
  return token.type === 'heading';
}

function isSectionHeading(token: Token): token is Tokens.Heading {
  return isHeading(token) && token.depth <= 2;
}

/** Tokens under the first `## <title>` heading, up to the next heading of depth <= 2. `title` is lower case. */
export function sectionTokens(tokens: readonly Token[], title: string): Token[] | undefined {
  const start = tokens.findIndex(
    token => isSectionHeading(token) && token.depth === 2 && token.text.trim().toLowerCase() === title
  );

  if (start < 0) {
    return undefined;
  }

  const rest = tokens.slice(start + 1);
  const end = rest.findIndex(isSectionHeading);

  return end < 0 ? rest : rest.slice(0, end);
}
