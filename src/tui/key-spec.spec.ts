import type { Key } from 'ink';

import { describe, expect, it } from 'vitest';

import { inkKey } from '../testing/ink-key.js';
import { specOf } from '../testing/key-overrides.js';
import { keySpecMatches, parseKeySpec } from './key-spec.js';

interface Press {
  readonly input: string;
  readonly key: Key;
}

function press(input: string, overrides: Partial<Key> = {}): Press {
  return { input, key: inkKey(overrides) };
}

function reasonOf(raw: string): string {
  const result = parseKeySpec(raw);
  if (result.ok) {
    throw new Error(`${raw} parsed as ${result.value.text}`);
  }

  return result.reason;
}

const VALID_KEYS =
  'up, down, left, right, enter, esc, tab, space, backspace, delete, home, end, pageup, pagedown, or one printable character';

const VALID_MODIFIERS = 'ctrl, alt, shift, meta';

describe('parseKeySpec and keySpecMatches', () => {
  it.each([
    { raw: 'a', text: 'a', matches: press('a'), rejects: press('a', { ctrl: true }) },
    { raw: 'K', text: 'K', matches: press('K', { shift: true }), rejects: press('k') },
    { raw: '7', text: '7', matches: press('7'), rejects: press('8') },
    { raw: '?', text: '?', matches: press('?'), rejects: press('?', { meta: true }) },
    { raw: '+', text: '+', matches: press('+'), rejects: press('=') },
    { raw: 'ctrl++', text: 'ctrl++', matches: press('+', { ctrl: true }), rejects: press('+') },
    {
      raw: 'shift+up',
      text: 'shift+up',
      matches: press('', { upArrow: true, shift: true }),
      rejects: press('', { upArrow: true }),
    },
    {
      raw: 'up',
      text: 'up',
      matches: press('', { upArrow: true }),
      rejects: press('', { upArrow: true, shift: true }),
    },
    { raw: 'ctrl+c', text: 'ctrl+c', matches: press('c', { ctrl: true }), rejects: press('c') },
    {
      raw: 'alt+down',
      text: 'alt+down',
      matches: press('', { downArrow: true, meta: true }),
      rejects: press('', { downArrow: true }),
    },
    { raw: 'pagedown', text: 'pagedown', matches: press('', { pageDown: true }), rejects: press('', { pageUp: true }) },
    { raw: 'enter', text: 'enter', matches: press('\r', { return: true }), rejects: press('', { tab: true }) },
    { raw: 'esc', text: 'esc', matches: press('', { escape: true }), rejects: press('', { escape: true, meta: true }) },
    { raw: 'space', text: 'space', matches: press(' '), rejects: press(' ', { ctrl: true }) },
    { raw: 'ctrl+space', text: 'ctrl+space', matches: press(' ', { ctrl: true }), rejects: press(' ') },
    {
      raw: 'meta+up',
      text: 'alt+up',
      matches: press('', { upArrow: true, meta: true }),
      rejects: press('', { upArrow: true }),
    },
    { raw: 'shift+k', text: 'K', matches: press('K', { shift: true }), rejects: press('k') },
    {
      raw: 'shift+alt+ctrl+up',
      text: 'ctrl+alt+shift+up',
      matches: press('', { upArrow: true, ctrl: true, meta: true, shift: true }),
      rejects: press('', { upArrow: true }),
    },
  ])('reads $raw as $text', ({ raw, text, matches, rejects }) => {
    const spec = specOf(raw);

    expect(spec.text).toBe(text);
    expect(keySpecMatches(spec, matches.input, matches.key)).toBe(true);
    expect(keySpecMatches(spec, rejects.input, rejects.key)).toBe(false);
  });

  it.each([
    { raw: '', reason: `empty key; valid keys: ${VALID_KEYS}; valid modifiers: ${VALID_MODIFIERS}` },
    { raw: 'foo', reason: `unknown key "foo"; valid keys: ${VALID_KEYS}; valid modifiers: ${VALID_MODIFIERS}` },
    { raw: 'ctrl+foo', reason: `unknown key "foo"; valid keys: ${VALID_KEYS}; valid modifiers: ${VALID_MODIFIERS}` },
    { raw: '\u0001', reason: `unknown key "\u0001"; valid keys: ${VALID_KEYS}; valid modifiers: ${VALID_MODIFIERS}` },
    { raw: 'hyper+a', reason: `unknown modifier "hyper"; valid modifiers: ${VALID_MODIFIERS}` },
    {
      raw: 'cmd+a',
      reason: `unknown modifier "cmd"; macOS terminals never send cmd; valid modifiers: ${VALID_MODIFIERS}`,
    },
    {
      raw: 'super+a',
      reason: `unknown modifier "super"; macOS terminals never send cmd; valid modifiers: ${VALID_MODIFIERS}`,
    },
    {
      raw: 'command+a',
      reason: `unknown modifier "command"; macOS terminals never send cmd; valid modifiers: ${VALID_MODIFIERS}`,
    },
    { raw: 'shift+shift+a', reason: 'modifier "shift" appears twice in "shift+shift+a"' },
    { raw: 'alt+meta+a', reason: 'modifier "meta" appears twice in "alt+meta+a"' },
    { raw: 'ctrl+', reason: '"ctrl+" has no key after the modifiers' },
    { raw: ' ', reason: 'write Space as space' },
    { raw: 'ctrl+ ', reason: 'write Space as space' },
    {
      raw: 'shift+/',
      reason: 'shift+ works only with letters and named keys; write the character itself, e.g. ? not shift+/',
    },
    { raw: 'ctrl+K', reason: 'ctrl and alt take a lowercase letter; write ctrl+k' },
    { raw: 'meta+shift+k', reason: 'ctrl and alt take a lowercase letter; write alt+k' },
  ])('rejects "$raw"', ({ raw, reason }) => {
    expect(reasonOf(raw)).toBe(reason);
  });
});
