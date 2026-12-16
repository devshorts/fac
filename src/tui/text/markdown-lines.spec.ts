import { describe, expect, it } from 'vitest';

import { renderMarkdown } from './markdown-lines.js';
import { lineText, type Span, type StyledLine } from './styled-text.js';
import { themeFor } from './theme.js';

function spanWith(lines: readonly StyledLine[], text: string): Span | undefined {
  return lines.flatMap(line => line.spans).find(piece => piece.text === text);
}

const THIRTY_WORDS = Array.from({ length: 30 }, (_, index) => `word${index}`).join(' ');

describe('renderMarkdown', () => {
  it.each([
    { name: 'h1 drops its marks', source: ['# Title'], width: 40, expected: ['Title'] },
    { name: 'h2 drops its marks', source: ['## Sub'], width: 40, expected: ['Sub'] },
    {
      name: 'inline code drops backticks',
      source: ['use `pnpm check` now'],
      width: 40,
      expected: ['use pnpm check now'],
    },
    { name: 'bold drops asterisks', source: ['a **big** deal'], width: 40, expected: ['a big deal'] },
    {
      name: 'dash list keeps its marker and indents continuations',
      source: ['- item one two three'],
      width: 10,
      expected: ['- item one', '  two', '  three'],
    },
    {
      name: 'numbered list indents continuations under the text',
      source: ['1. alpha beta gamma'],
      width: 10,
      expected: ['1. alpha', '   beta', '   gamma'],
    },
    { name: 'nested list keeps its indent', source: ['  - nested'], width: 40, expected: ['  - nested'] },
    { name: 'blank line stays blank', source: ['a', '', 'b'], width: 40, expected: ['a', '', 'b'] },
    {
      name: 'a long word hard-breaks',
      source: ['x'.repeat(30)],
      width: 10,
      expected: ['x'.repeat(10), 'x'.repeat(10), 'x'.repeat(10)],
    },
    {
      name: 'fenced code drops fence lines and keeps the indent',
      source: ['```ts', '  const a = 1;', '```'],
      width: 40,
      expected: ['  const a = 1;'],
    },
    { name: 'quotes keep their marker', source: ['> quoted'], width: 40, expected: ['> quoted'] },
    {
      name: 'a markdown link shows its label',
      source: ['see [site](https://a.b) here'],
      width: 40,
      expected: ['see site here'],
    },
    { name: 'an autolink shows the url', source: ['<https://a.b/c>'], width: 40, expected: ['https://a.b/c'] },
    {
      name: 'a list nested under an item indents under the item text',
      source: ['- parent', '  - child', '- next'],
      width: 40,
      expected: ['- parent', '  - child', '- next'],
    },
    { name: 'escaped marks render literally', source: ['a \\*b\\* c'], width: 40, expected: ['a *b* c'] },
    { name: 'line breaks inside a paragraph stay', source: ['one', 'two'], width: 40, expected: ['one', 'two'] },
    { name: 'two blank lines stay two', source: ['a', '', '', 'b'], width: 40, expected: ['a', '', '', 'b'] },
  ])('$name', ({ source, width, expected }) => {
    expect(renderMarkdown(source, width).map(lineText)).toEqual(expected);
  });

  it('renders headings bold and bright', () => {
    expect(renderMarkdown(['# Title'], 40)[0]?.spans).toEqual([{ text: 'Title', tone: 'bright', bold: true }]);
  });

  it('renders inline code in the code tone', () => {
    const code = spanWith(renderMarkdown(['use `pnpm check` now'], 40), 'pnpm check');

    expect(code?.tone).toBe('code');
    expect(themeFor('truecolor').text('code').color).toBe('#79c0ff');
  });

  it('renders bold text bold', () => {
    expect(spanWith(renderMarkdown(['a **big** deal'], 40), 'big')?.bold).toBe(true);
  });

  it('wraps a paragraph to the width without losing words or adding an ellipsis', () => {
    const lines = renderMarkdown([THIRTY_WORDS], 20).map(lineText);

    expect(lines.every(line => line.length <= 20)).toBe(true);
    expect(lines.some(line => line.endsWith('...'))).toBe(false);
    expect(lines.join(' ')).toBe(THIRTY_WORDS);
  });

  it('renders fenced lines in the code tone', () => {
    const lines = renderMarkdown(['```', 'echo `x` **y**', '```'], 40);

    expect(lines).toEqual([{ spans: [{ text: 'echo `x` **y**', tone: 'code' }] }]);
  });

  it('renders quotes dim', () => {
    expect(renderMarkdown(['> quoted'], 40)[0]?.spans.every(piece => piece.tone === 'dim')).toBe(true);
  });

  it('gives a markdown link label the url', () => {
    expect(spanWith(renderMarkdown(['[site](https://a.b)'], 40), 'site')).toMatchObject({ url: 'https://a.b' });
  });

  it('gives a bare url an underlined code span with the url', () => {
    expect(spanWith(renderMarkdown(['go to https://a.b/c now'], 40), 'https://a.b/c')).toEqual({
      text: 'https://a.b/c',
      tone: 'code',
      underline: true,
      url: 'https://a.b/c',
    });
  });

  it('does not link a url inside inline code', () => {
    const piece = spanWith(renderMarkdown(['run `curl https://a.b/c`'], 40), 'curl https://a.b/c');

    expect(piece?.tone).toBe('code');
    expect(piece?.url).toBeUndefined();
  });

  it('drops a file link target but keeps its label', () => {
    const piece = spanWith(renderMarkdown(['[notes](file:///tmp/run.command)'], 40), 'notes');

    expect(piece?.url).toBeUndefined();
  });

  it('drops an unsafe link target but keeps its label', () => {
    const piece = spanWith(renderMarkdown(['[x](javascript:alert(1))'], 40), 'x');

    expect(piece?.url).toBeUndefined();
  });
});
