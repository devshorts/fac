import type { Token, Tokens } from 'marked';

function isHeading(token: Token): token is Tokens.Heading {
  return token.type === 'heading';
}

/** Whether the token is a `## <title>` heading, ignoring case; `title` is lower case. */
export function isSectionHeading(token: Token, title: string): boolean {
  return isHeading(token) && token.depth === 2 && token.text.trim().toLowerCase() === title;
}
