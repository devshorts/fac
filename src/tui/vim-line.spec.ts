import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { pressVimKey, startVimLine, type VimKey, type VimLine } from './vim-line.js';

const NAMED_KEYS: Readonly<Record<string, VimKey>> = {
  '<bs>': 'backspace',
  '<cr>': 'enter',
  '<esc>': 'esc',
  '<left>': 'left',
  '<right>': 'right',
};

/** Keys as vim writes them: `dw<esc>`. */
function keysOf(text: string): VimKey[] {
  return (text.match(/<[a-z]+>|./gu) ?? []).map(key => NAMED_KEYS[key] ?? { char: key });
}

function pressAll(line: VimLine, keys: string): VimLine {
  return keysOf(keys).reduce((current, key) => pressVimKey(current, key).line, line);
}

function normalAt(text: string, cursor: number): VimLine {
  return { mode: 'normal', text, cursor, undo: [], pending: undefined };
}

function insertAt(text: string, cursor: number): VimLine {
  return { mode: 'insert', text, cursor, undo: [], before: { text, cursor } };
}

function shown({ text, cursor, mode }: VimLine): { text: string; cursor: number; mode: string } {
  return { text, cursor, mode };
}

describe('NORMAL motions and edits', () => {
  it.each([
    { text: 'abc', cursor: 1, keys: 'h', expected: ['abc', 0, 'normal'] },
    { text: 'abc', cursor: 0, keys: 'h', expected: ['abc', 0, 'normal'] },
    { text: 'abc', cursor: 1, keys: '<left>', expected: ['abc', 0, 'normal'] },
    { text: 'abc', cursor: 1, keys: 'l', expected: ['abc', 2, 'normal'] },
    { text: 'abc', cursor: 2, keys: 'l', expected: ['abc', 2, 'normal'] },
    { text: 'abc', cursor: 0, keys: '<right>', expected: ['abc', 1, 'normal'] },
    { text: '  ab', cursor: 3, keys: '0', expected: ['  ab', 0, 'normal'] },
    { text: 'abc', cursor: 0, keys: '$', expected: ['abc', 2, 'normal'] },

    { text: 'foo bar', cursor: 0, keys: 'w', expected: ['foo bar', 4, 'normal'] },
    { text: 'foo bar', cursor: 3, keys: 'w', expected: ['foo bar', 4, 'normal'] },
    { text: 'foo bar', cursor: 4, keys: 'w', expected: ['foo bar', 6, 'normal'] },
    { text: 'foo  ', cursor: 0, keys: 'w', expected: ['foo  ', 4, 'normal'] },
    { text: 'foo.bar', cursor: 0, keys: 'w', expected: ['foo.bar', 3, 'normal'] },
    { text: 'foo.bar', cursor: 3, keys: 'w', expected: ['foo.bar', 4, 'normal'] },
    { text: 'a_1 b', cursor: 0, keys: 'w', expected: ['a_1 b', 4, 'normal'] },

    { text: 'foo bar', cursor: 6, keys: 'b', expected: ['foo bar', 4, 'normal'] },
    { text: 'foo bar', cursor: 4, keys: 'b', expected: ['foo bar', 0, 'normal'] },
    { text: 'foo.bar', cursor: 4, keys: 'b', expected: ['foo.bar', 3, 'normal'] },
    { text: '  foo', cursor: 2, keys: 'b', expected: ['  foo', 0, 'normal'] },
    { text: 'foo', cursor: 0, keys: 'b', expected: ['foo', 0, 'normal'] },

    { text: 'foo bar', cursor: 0, keys: 'e', expected: ['foo bar', 2, 'normal'] },
    { text: 'foo bar', cursor: 2, keys: 'e', expected: ['foo bar', 6, 'normal'] },
    { text: 'foo.bar', cursor: 2, keys: 'e', expected: ['foo.bar', 3, 'normal'] },
    { text: 'foo  ', cursor: 2, keys: 'e', expected: ['foo  ', 4, 'normal'] },

    { text: 'abc', cursor: 1, keys: 'x', expected: ['ac', 1, 'normal'] },
    { text: 'abc', cursor: 2, keys: 'x', expected: ['ab', 1, 'normal'] },
    { text: 'a', cursor: 0, keys: 'x', expected: ['', 0, 'normal'] },
    { text: 'a\u{1F600}b', cursor: 1, keys: 'x', expected: ['ab', 1, 'normal'] },

    { text: 'hello world', cursor: 0, keys: 'dw', expected: ['world', 0, 'normal'] },
    { text: 'foo bar', cursor: 5, keys: 'dw', expected: ['foo b', 4, 'normal'] },
    { text: 'foo.bar', cursor: 0, keys: 'dw', expected: ['.bar', 0, 'normal'] },
    { text: 'foo  bar', cursor: 3, keys: 'dw', expected: ['foobar', 3, 'normal'] },
    { text: 'foo bar', cursor: 5, keys: 'dd', expected: ['', 0, 'normal'] },
    { text: 'foo bar', cursor: 4, keys: 'D', expected: ['foo ', 3, 'normal'] },
    { text: 'foo', cursor: 0, keys: 'D', expected: ['', 0, 'normal'] },

    { text: 'foo bar', cursor: 0, keys: 'cw', expected: [' bar', 0, 'insert'] },
    { text: 'foo bar', cursor: 2, keys: 'cw', expected: ['fo bar', 2, 'insert'] },
    { text: 'foo bar', cursor: 4, keys: 'cw', expected: ['foo ', 4, 'insert'] },
    { text: 'foo  bar', cursor: 3, keys: 'cw', expected: ['foobar', 3, 'insert'] },
    { text: 'foo bar', cursor: 5, keys: 'cc', expected: ['', 0, 'insert'] },
    { text: 'foo bar', cursor: 4, keys: 'C', expected: ['foo ', 4, 'insert'] },

    { text: 'abc', cursor: 1, keys: 'i', expected: ['abc', 1, 'insert'] },
    { text: 'abc', cursor: 1, keys: 'a', expected: ['abc', 2, 'insert'] },
    { text: 'abc', cursor: 2, keys: 'a', expected: ['abc', 3, 'insert'] },
    { text: '  abc', cursor: 4, keys: 'I', expected: ['  abc', 2, 'insert'] },
    { text: '   ', cursor: 0, keys: 'I', expected: ['   ', 3, 'insert'] },
    { text: 'abc', cursor: 0, keys: 'A', expected: ['abc', 3, 'insert'] },
    { text: 'abc', cursor: 0, keys: 'o', expected: ['abc', 3, 'insert'] },

    { text: 'foo bar', cursor: 0, keys: 'd<esc>w', expected: ['foo bar', 4, 'normal'] },
    { text: 'foo bar', cursor: 4, keys: 'dj', expected: ['foo bar', 4, 'normal'] },
    { text: 'foo bar', cursor: 4, keys: 'dhx', expected: ['foo ar', 4, 'normal'] },
    { text: 'foo bar', cursor: 4, keys: 'dcw', expected: ['foo bar', 6, 'normal'] },
    { text: 'foo bar', cursor: 4, keys: 'c<left>', expected: ['foo bar', 4, 'normal'] },
    { text: 'foo', cursor: 1, keys: 'jkqpgGz ', expected: ['foo', 1, 'normal'] },
    { text: 'foo', cursor: 1, keys: '<bs>', expected: ['foo', 1, 'normal'] },
  ])('$keys at $cursor of "$text"', ({ text, cursor, keys, expected }) => {
    const line = pressAll(normalAt(text, cursor), keys);

    expect([line.text, line.cursor, line.mode]).toEqual(expected);
  });

  it.each(['h', 'l', '0', '$', 'w', 'b', 'e', 'x', 'dw', 'dd', 'D', 'u'])('%s on an empty line does nothing', keys => {
    expect(shown(pressAll(normalAt('', 0), keys))).toEqual({ text: '', cursor: 0, mode: 'normal' });
  });

  it.each(['cw', 'cc', 'C', 'i', 'a', 'I', 'A', 'o'])('%s on an empty line starts INSERT', keys => {
    expect(shown(pressAll(normalAt('', 0), keys))).toEqual({ text: '', cursor: 0, mode: 'insert' });
  });
});

describe('INSERT', () => {
  it.each([
    { text: 'ac', cursor: 1, keys: 'b', expected: ['abc', 2, 'insert'] },
    { text: 'ab', cursor: 2, keys: 'dw', expected: ['abdw', 4, 'insert'] },
    { text: 'ab', cursor: 1, keys: '\u{1F600}', expected: ['a\u{1F600}b', 2, 'insert'] },
    { text: 'abc', cursor: 2, keys: '<bs>', expected: ['ac', 1, 'insert'] },
    { text: 'abc', cursor: 0, keys: '<bs>', expected: ['abc', 0, 'insert'] },
    { text: 'a\u{1F600}', cursor: 2, keys: '<bs>', expected: ['a', 1, 'insert'] },
    { text: 'abc', cursor: 1, keys: '<left><left>', expected: ['abc', 0, 'insert'] },
    { text: 'abc', cursor: 2, keys: '<right><right>', expected: ['abc', 3, 'insert'] },
    { text: 'abc', cursor: 3, keys: '<esc>', expected: ['abc', 2, 'normal'] },
    { text: 'abc', cursor: 0, keys: '<esc>', expected: ['abc', 0, 'normal'] },
    { text: '', cursor: 0, keys: '<esc>', expected: ['', 0, 'normal'] },
  ])('$keys at $cursor of "$text"', ({ text, cursor, keys, expected }) => {
    const line = pressAll(insertAt(text, cursor), keys);

    expect([line.text, line.cursor, line.mode]).toEqual(expected);
  });

  it('opens with the cursor at the end and nothing to undo', () => {
    const line = startVimLine('a\u{1F600}b');

    expect(shown(line)).toEqual({ text: 'a\u{1F600}b', cursor: 3, mode: 'insert' });
    expect(shown(pressAll(line, '<esc>u'))).toEqual({ text: 'a\u{1F600}b', cursor: 2, mode: 'normal' });
  });
});

describe('undo', () => {
  it('u after dw restores the text and the cursor', () => {
    const line = pressAll(normalAt('foo bar baz', 4), 'dwu');

    expect(shown(line)).toEqual({ text: 'foo bar baz', cursor: 4, mode: 'normal' });
  });

  it.each(['x', 'dd', 'D'])('u after %s restores the text and the cursor', keys => {
    const line = pressAll(normalAt('foo bar', 5), `${keys}u`);

    expect(shown(line)).toEqual({ text: 'foo bar', cursor: 5, mode: 'normal' });
  });

  it.each(['cwnew<esc>', 'ccnew<esc>', 'Cnew<esc>', 'cc<esc>', 'inew<esc>'])('%s is one step', keys => {
    const line = pressAll(normalAt('foo bar', 4), `${keys}u`);

    expect(shown(line)).toEqual({ text: 'foo bar', cursor: 4, mode: 'normal' });
  });

  it('undoes the typing that opened the line', () => {
    expect(shown(pressAll(startVimLine(''), 'abc<esc>u'))).toEqual({ text: '', cursor: 0, mode: 'normal' });
  });

  it('undoes one step per u, newest first, and stops at the oldest', () => {
    const edited = pressAll(normalAt('abc', 0), 'xx');

    expect(pressAll(edited, 'u').text).toBe('bc');
    expect(pressAll(edited, 'uu').text).toBe('abc');
    expect(pressAll(edited, 'uuu').text).toBe('abc');
  });

  it('keeps no step for an INSERT session that changed nothing', () => {
    expect(pressAll(normalAt('abc', 0), 'xA<esc>u').text).toBe('abc');
  });

  it('keeps the cursor on a character when it restores a cursor past the end', () => {
    const line = pressAll(startVimLine('ab'), 'c<esc>u');

    expect(shown(line)).toEqual({ text: 'ab', cursor: 1, mode: 'normal' });
  });
});

describe('effects', () => {
  it.each([
    { name: 'enter in INSERT', line: insertAt('abc', 1), keys: '<cr>', effect: 'submit' },
    { name: 'enter in NORMAL', line: normalAt('abc', 1), keys: '<cr>', effect: 'submit' },
    { name: 'esc in INSERT', line: insertAt('abc', 1), keys: '<esc>', effect: 'none' },
    { name: 'esc in NORMAL', line: normalAt('abc', 1), keys: '<esc>', effect: 'cancel' },
    { name: 'esc after d', line: pressAll(normalAt('abc', 1), 'd'), keys: '<esc>', effect: 'none' },
    { name: 'a letter', line: normalAt('abc', 1), keys: 'q', effect: 'none' },
  ] as const)('$name: $effect', ({ line, keys, effect }) => {
    const steps = keysOf(keys).map(key => pressVimKey(line, key));

    expect(steps.map(step => step.effect)).toEqual([effect]);
  });

  it.each([insertAt('abc', 1), normalAt('abc', 1)])('enter leaves the $mode line as it is', line => {
    expect(pressVimKey(line, 'enter').line).toEqual(line);
  });
});

describe('vim-line.ts', () => {
  it('imports neither ink nor react', () => {
    const source = fs.readFileSync(new URL('vim-line.ts', import.meta.url), 'utf8');

    expect(source).not.toMatch(/from '(?:ink|react)/);
  });
});
