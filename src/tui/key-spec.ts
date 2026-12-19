import type { Key } from 'ink';

import type { Checked } from '../config/parsing/zod-issues.js';

export const KEY_MODIFIERS = ['ctrl', 'alt', 'shift', 'meta'] as const;
type KeyModifier = (typeof KEY_MODIFIERS)[number];

export const NAMED_KEYS = [
  'up',
  'down',
  'left',
  'right',
  'enter',
  'esc',
  'tab',
  'space',
  'backspace',
  'delete',
  'home',
  'end',
  'pageup',
  'pagedown',
] as const;
export type NamedKey = (typeof NAMED_KEYS)[number];

/** One key press a binding accepts, e.g. "shift+up", "K" or "ctrl+g". */
export interface KeySpec {
  readonly key: { readonly kind: 'char'; readonly char: string } | { readonly kind: 'named'; readonly name: NamedKey };
  readonly ctrl: boolean;
  /** Ink reports alt (Option, Meta) as `key.meta`. */
  readonly alt: boolean;
  /** Always false for kind 'char': shift+k is the character K. */
  readonly shift: boolean;
  /** Canonical text, modifiers in ctrl, alt, shift order. Two specs with equal text are the same key. */
  readonly text: string;
}

const MODIFIER_CHOICES = `valid modifiers: ${KEY_MODIFIERS.join(', ')}`;
const KEY_CHOICES = `valid keys: ${NAMED_KEYS.join(', ')}, or one printable character; ${MODIFIER_CHOICES}`;
const COMMAND_MODIFIERS: readonly string[] = ['cmd', 'super', 'command'];
const PRINTABLE_CHARACTER = /^[^\p{C}\p{Z}]$/u;

/** The Ink flag of each named key; Ink has none for Space and delivers it as the input ' '. */
const INK_FLAGS: Readonly<Record<Exclude<NamedKey, 'space'>, keyof Key>> = {
  up: 'upArrow',
  down: 'downArrow',
  left: 'leftArrow',
  right: 'rightArrow',
  enter: 'return',
  esc: 'escape',
  tab: 'tab',
  backspace: 'backspace',
  delete: 'delete',
  home: 'home',
  end: 'end',
  pageup: 'pageUp',
  pagedown: 'pageDown',
};

type Failed = Extract<Checked<never>, { ok: false }>;

function failed(reason: string): Failed {
  return { ok: false, reason };
}

/** The last part is the key, so a trailing '+' after another '+' is the plus character. */
function splitSpec(raw: string): { modifiers: string[]; key: string } {
  if (raw === '+') {
    return { modifiers: [], key: '+' };
  }
  if (raw.endsWith('++')) {
    return { modifiers: raw.slice(0, -2).split('+'), key: '+' };
  }
  const parts = raw.split('+');

  return { modifiers: parts.slice(0, -1), key: parts.at(-1) ?? '' };
}

function isModifier(name: string): name is KeyModifier {
  return (KEY_MODIFIERS as readonly string[]).includes(name);
}

function isNamedKey(name: string): name is NamedKey {
  return (NAMED_KEYS as readonly string[]).includes(name);
}

/** 'meta' and 'alt' are the same modifier. */
function canonicalModifier(name: KeyModifier): Exclude<KeyModifier, 'meta'> {
  return name === 'meta' ? 'alt' : name;
}

type Modifiers = Pick<KeySpec, 'alt' | 'ctrl' | 'shift'>;

function parseModifiers(names: readonly string[], raw: string): Checked<Modifiers> {
  const modifiers = { ctrl: false, alt: false, shift: false };

  for (const name of names) {
    if (!isModifier(name)) {
      const hint = COMMAND_MODIFIERS.includes(name) ? 'macOS terminals never send cmd; ' : '';

      return failed(`unknown modifier "${name}"; ${hint}${MODIFIER_CHOICES}`);
    }
    const modifier = canonicalModifier(name);
    if (modifiers[modifier]) {
      return failed(`modifier "${name}" appears twice in "${raw}"`);
    }
    modifiers[modifier] = true;
  }

  return { ok: true, value: modifiers };
}

function modifierPrefix({ ctrl, alt, shift }: Modifiers): string {
  return `${ctrl ? 'ctrl+' : ''}${alt ? 'alt+' : ''}${shift ? 'shift+' : ''}`;
}

function charSpec(char: string, modifiers: Modifiers): Checked<KeySpec> {
  if (modifiers.shift && !/^[a-z]$/i.test(char)) {
    return failed('shift+ works only with letters and named keys; write the character itself, e.g. ? not shift+/');
  }
  const typed = modifiers.shift ? char.toUpperCase() : char;
  const unshifted = { ...modifiers, shift: false };
  const prefix = modifierPrefix(unshifted);
  if (prefix !== '' && /^[A-Z]$/.test(typed)) {
    return failed(`ctrl and alt take a lowercase letter; write ${prefix}${typed.toLowerCase()}`);
  }

  return { ok: true, value: { key: { kind: 'char', char: typed }, ...unshifted, text: `${prefix}${typed}` } };
}

/** Reads "<modifier>+...+<key>"; a failure's reason lists what is valid or says what to write instead. */
export function parseKeySpec(raw: string): Checked<KeySpec> {
  if (raw === '') {
    return failed(`empty key; ${KEY_CHOICES}`);
  }
  const { modifiers: names, key } = splitSpec(raw);
  const modifiers = parseModifiers(names, raw);
  if (!modifiers.ok) {
    return modifiers;
  }

  if (key === '') {
    return failed(`"${raw}" has no key after the modifiers`);
  }
  if (key.trim() === '') {
    return failed('write Space as space');
  }
  if (isNamedKey(key)) {
    return {
      ok: true,
      value: {
        key: { kind: 'named', name: key },
        ...modifiers.value,
        text: `${modifierPrefix(modifiers.value)}${key}`,
      },
    };
  }
  if (!PRINTABLE_CHARACTER.test(key)) {
    return failed(`unknown key "${key}"; ${KEY_CHOICES}`);
  }

  return charSpec(key, modifiers.value);
}

/** Modifiers must match exactly, except shift on a character, which Ink sets for every capital letter. */
export function keySpecMatches(spec: KeySpec, input: string, key: Key): boolean {
  if (key.ctrl !== spec.ctrl || key.meta !== spec.alt) {
    return false;
  }
  if (spec.key.kind === 'char') {
    return input === spec.key.char;
  }
  if (key.shift !== spec.shift) {
    return false;
  }

  return spec.key.name === 'space' ? input === ' ' : key[INK_FLAGS[spec.key.name]] === true;
}

/** The key types a character into a text input instead of naming a command. */
export function typesText(spec: KeySpec): boolean {
  return !spec.ctrl && !spec.alt && (spec.key.kind === 'char' || spec.key.name === 'space');
}
