import type { Key } from 'ink';

import type { KeyBindingSet } from '../key-binding-set.js';
import type { KeyScope } from '../key-scopes.js';
import type { KeySpec } from '../key-spec.js';
import type { ControlSessionState } from './control-session.js';

import { ANY_OTHER_KEY } from '../key-binding.js';

export type TuiTab = 'control' | 'tasks';

export type TabKeyOutcome = { kind: 'none' } | { kind: 'quit' } | { kind: 'restart' } | { kind: 'switch' };

type ControlScope = Extract<KeyScope, 'control' | 'control-ended'>;

const CTRL_LETTER_OFFSET = 96;
const CTRL_SYMBOL_OFFSET = 64;

export function controlScope(state: ControlSessionState): ControlScope {
  return state.kind === 'running' ? 'control' : 'control-ended';
}

export interface TabKeyPress {
  readonly input: string;
  readonly key: Key;
  readonly tab: TuiTab;
  readonly state: ControlSessionState;
  readonly keys: KeyBindingSet;
}

/**
 * What fac does with a key Ink parsed. The tasks tab resolves in scope 'control', so the switch key works from every
 * App scope. Ctrl-C quits from the tasks tab; on the control tab it belongs to the session.
 */
export function tabKeyOutcome({ input, key, tab, state, keys }: TabKeyPress): TabKeyOutcome {
  const scope = tab === 'tasks' ? 'control' : controlScope(state);
  const action = keys.resolve(input, key, scope);

  if (action === 'switch-tab') {
    return { kind: 'switch' };
  }
  if (action === 'control-restart' && tab === 'control') {
    return { kind: 'restart' };
  }
  if (tab === 'tasks' && key.ctrl && input === 'c') {
    return { kind: 'quit' };
  }

  return { kind: 'none' };
}

/** The C0 byte of a ctrl+<char> chord without alt; undefined for every other spec. */
function ctrlByte(spec: KeySpec): string | undefined {
  if (!spec.ctrl || spec.alt || spec.key.kind !== 'char') {
    return undefined;
  }
  const code = spec.key.char.charCodeAt(0);

  if (spec.key.char >= 'a' && spec.key.char <= 'z') {
    return String.fromCharCode(code - CTRL_LETTER_OFFSET);
  }
  if (spec.key.char >= '@' && spec.key.char <= '_') {
    return String.fromCharCode(code - CTRL_SYMBOL_OFFSET);
  }

  return undefined;
}

/** The raw bytes of the switch keys that are ctrl+<char> chords (ctrl+\ is '\x1c'); stripped from forwarded input. */
export function switchKeyBytes(keys: KeyBindingSet): readonly string[] {
  return keys
    .inScope('control')
    .filter(binding => binding.row.action === 'switch-tab')
    .flatMap(binding => (binding.keys === ANY_OTHER_KEY ? [] : binding.keys))
    .flatMap(spec => ctrlByte(spec) ?? []);
}
