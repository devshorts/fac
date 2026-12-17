import { Command } from 'commander';
import { describe, expect, it } from 'vitest';

import { Invocation } from './command-spec.js';

function invocationOf(...args: string[]): Invocation {
  const command = new Command('draw').option('--json').option('--svg [file]').option('--size <size>');
  command.option('--after <id>', 'Repeatable', (id, ids: string[]) => [...ids, id], []);
  command.parse(args, { from: 'user' });

  return Invocation.of(command);
}

describe('Invocation.isGiven', () => {
  it.each([
    { name: 'a flag', args: ['--json'], given: ['json'] },
    { name: 'an optional value left out', args: ['--svg'], given: ['svg'] },
    { name: 'an optional value', args: ['--svg', 'out.svg'], given: ['svg'] },
    { name: 'an empty value', args: ['--size', ''], given: ['size'] },
    { name: 'a repeatable option', args: ['--after', 'T-001'], given: ['after'] },
    { name: 'no option', args: [], given: [] },
  ])('holds only for the options on the command line: $name', ({ args, given }) => {
    const invocation = invocationOf(...args);

    expect(['json', 'svg', 'size', 'after'].filter(option => invocation.isGiven(option))).toEqual(given);
  });
});

describe('Invocation lists', () => {
  it.each([
    { name: 'in the order given', values: ['b', 'a'], expected: ['b', 'a'] },
    { name: 'without what is not text', values: ['a', 1, undefined], expected: ['a'] },
    { name: 'empty when absent', values: undefined, expected: [] },
  ])('reads a variadic argument and a repeatable option alike: $name', ({ values, expected }) => {
    const invocation = new Invocation([values], { after: values });

    expect(invocation.textList(0)).toEqual(expected);
    expect(invocation.optionList('after')).toEqual(expected);
  });
});
