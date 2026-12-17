import type { KeyAction } from '../tui/key-bindings.js';
import type { KeyScope } from '../tui/key-scopes.js';

import { KeyBindingSet } from '../tui/key-binding-set.js';
import { type KeySpec, parseKeySpec } from '../tui/key-spec.js';

/** Key specs per scope and action, as a keybindings file writes them. */
export type KeysByScope = Partial<Record<KeyScope, Partial<Record<KeyAction, readonly string[]>>>>;

/** The file `customKeys` claims its keys come from; nothing reads it. */
export const CUSTOM_KEYS_FILE = '/config/fac/keybindings.yml';

/** The spec `text` writes; throws when it is not one. */
export function specOf(text: string): KeySpec {
  const spec = parseKeySpec(text);
  if (!spec.ok) {
    throw new Error(spec.reason);
  }

  return spec.value;
}

/** The default keys with `scopes` merged over them. */
export function customKeys(scopes: KeysByScope): KeyBindingSet {
  const overrides = new Map(
    Object.entries(scopes).map(([scope, actions]) => [
      scope as KeyScope,
      new Map(Object.entries(actions).map(([action, keys]) => [action as KeyAction, keys.map(specOf)])),
    ])
  );

  return KeyBindingSet.withOverrides(overrides, CUSTOM_KEYS_FILE);
}
