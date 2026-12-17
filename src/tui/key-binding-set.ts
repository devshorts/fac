import type { Key } from 'ink';

import type { PauseKeyEffect } from './pause-key.js';

import { ANY_OTHER_KEY, type FooterEntry, type HelpSectionId, type KeyBinding } from './key-binding.js';
import { KEY_BINDINGS, type KeyAction } from './key-bindings.js';
import { KEY_SCOPES, type KeyScope } from './key-scopes.js';
import { type KeySpec, keySpecMatches, parseKeySpec } from './key-spec.js';

/** Keys per (scope, action); a listed action loses its default keys in that scope, and [] unbinds it. */
export type KeyOverrides = ReadonlyMap<KeyScope, ReadonlyMap<KeyAction, readonly KeySpec[]>>;

/** One action in one scope with the keys in effect. */
export interface EffectiveBinding {
  readonly scope: KeyScope;
  readonly row: KeyBinding<KeyAction>;
  readonly keys: readonly KeySpec[] | typeof ANY_OTHER_KEY;
  readonly source: 'default' | 'user';
}

export interface KeyConflict {
  readonly scope: KeyScope;
  /** Canonical key text. */
  readonly key: string;
  readonly actions: readonly [KeyAction, KeyAction];
}

export interface FooterItem {
  readonly key: string;
  readonly label: string;
}

export interface FooterState {
  /** The text input of the scope holds nothing to send. */
  readonly inputEmpty?: boolean;
  /** A task is selected and is neither done nor cancelled. */
  readonly taskCancellable?: boolean;
  /** The tab on screen has several panes. */
  readonly severalPanes?: boolean;
  /** Labels that replace the table's, for keys whose effect depends on the selected task. */
  readonly labels?: Readonly<Partial<Record<KeyAction, string>>>;
  /** What the pause key does to the selected task; undefined leaves its item out. */
  readonly pauseEffect?: PauseKeyEffect | undefined;
  /** The gate with the keys asks no questions. */
  readonly noQuestions?: boolean;
  /** Actions whose items are left out. */
  readonly hidden?: readonly KeyAction[];
}

export interface HelpRow {
  readonly key: string;
  readonly description: string;
}

export const UNBOUND_TEXT = '(none)';
const KEY_SEPARATOR = '/';
const ANY_OTHER_KEY_TEXT = 'any other key';
const FOOTER_ANY_KEY_TEXT = 'any key';

function defaultKeys(row: KeyBinding<KeyAction>): EffectiveBinding['keys'] {
  if (row.keys === ANY_OTHER_KEY) {
    return ANY_OTHER_KEY;
  }

  return row.keys.map(text => {
    const spec = parseKeySpec(text);
    if (!spec.ok) {
      throw new Error(`Default key of ${row.action}: ${spec.reason}`);
    }

    return spec.value;
  });
}

function distinctKeys(specs: readonly KeySpec[]): KeySpec[] {
  return [...new Map(specs.map(spec => [spec.text, spec])).values()];
}

function assertRemappable(overrides: KeyOverrides): void {
  for (const [scope, actions] of overrides) {
    for (const action of actions.keys()) {
      const row = KEY_BINDINGS.find(candidate => candidate.action === action && candidate.scopes.includes(scope));
      if (row === undefined || row.keys === ANY_OTHER_KEY) {
        throw new Error(`${scope} has no remappable action ${action}`);
      }
    }
  }
}

function effectiveBinding(row: KeyBinding<KeyAction>, scope: KeyScope, overrides: KeyOverrides): EffectiveBinding {
  const custom = overrides.get(scope)?.get(row.action);
  if (custom === undefined) {
    return { scope, row, keys: defaultKeys(row), source: 'default' };
  }

  return { scope, row, keys: distinctKeys(custom), source: 'user' };
}

function joinKeys(texts: readonly string[]): string | undefined {
  return texts.length === 0 ? undefined : texts.join(KEY_SEPARATOR);
}

function footerLabel(
  action: KeyAction,
  footer: FooterEntry<KeyAction>,
  { inputEmpty = false, noQuestions = false, labels = {}, pauseEffect }: FooterState
): string {
  return (
    (footer.namesPauseEffect === true ? pauseEffect : undefined) ??
    (inputEmpty ? footer.emptyLabel : undefined) ??
    (noQuestions ? footer.noQuestionsLabel : undefined) ??
    labels[action] ??
    footer.label
  );
}

function keyTexts(binding: EffectiveBinding, anyOtherKey: string): readonly string[] {
  return binding.keys === ANY_OTHER_KEY ? [anyOtherKey] : binding.keys.map(spec => spec.text);
}

/** The key table with the user's keys merged in: what every screen dispatches on and shows. Immutable. */
export class KeyBindingSet {
  private constructor(
    private readonly bindings: ReadonlyMap<KeyScope, readonly EffectiveBinding[]>,
    /** The keybindings file, when it sets at least one action. */
    readonly customKeysFile: string | undefined
  ) {}

  static defaults(): KeyBindingSet {
    return KeyBindingSet.withOverrides(new Map());
  }

  /** `file` is where the overrides came from. Throws when a scope has no such action or the action takes any other key. */
  static withOverrides(overrides: KeyOverrides, file?: string): KeyBindingSet {
    assertRemappable(overrides);

    const bindings = new Map(
      KEY_SCOPES.map(scope => [
        scope,
        KEY_BINDINGS.filter(row => row.scopes.includes(scope)).map(row => effectiveBinding(row, scope, overrides)),
      ])
    );

    const setsAnAction = [...overrides.values()].some(actions => actions.size > 0);

    return new KeyBindingSet(bindings, setsAnAction ? file : undefined);
  }

  /** Keys bound to two actions of one scope. */
  conflicts(): readonly KeyConflict[] {
    return KEY_SCOPES.flatMap(scope => this.conflictsIn(scope));
  }

  /** The first key of the action, for text that names one key; undefined when `scope` binds none. */
  firstKey(action: KeyAction, scope: KeyScope): string | undefined {
    return this.textsOf(action, scope)[0];
  }

  /** The first key of each action, joined with '/'; undefined when `scope` binds none of them. */
  firstKeys(actions: readonly KeyAction[], scope: KeyScope): string | undefined {
    return joinKeys(actions.flatMap(action => this.firstKey(action, scope) ?? []));
  }

  /**
   * The footer of a scope, by `order`, then table order. Unbound actions are left out, and so is an item with no
   * bound action, a hidden one, one that needs a cancellable task or several panes when there are none, or a pause key with no effect.
   */
  footer(scope: KeyScope, state: FooterState = {}): readonly FooterItem[] {
    const { taskCancellable = false, severalPanes = false, hidden = [], pauseEffect } = state;

    const rows = this.inScope(scope)
      .flatMap(({ row: { action, scopes, footer } }) =>
        footer === undefined || !(footer.scopes ?? scopes).includes(scope) ? [] : [{ action, footer }]
      )
      .filter(({ footer }) => taskCancellable || footer.needsCancellableTask !== true)
      .filter(({ footer }) => severalPanes || footer.needsSeveralPanes !== true)
      .filter(({ footer }) => pauseEffect !== undefined || footer.namesPauseEffect !== true)
      .filter(({ action }) => !hidden.includes(action));

    const ordered = rows.toSorted((left, right) => (left.footer.order ?? 0) - (right.footer.order ?? 0));

    return ordered.flatMap(({ action, footer }) => {
      const key = joinKeys(
        (footer.actions ?? [action]).flatMap(named =>
          this.textsOf(named, scope, FOOTER_ANY_KEY_TEXT).slice(0, footer.count ?? 1)
        )
      );

      return key === undefined ? [] : [{ key, label: footerLabel(action, footer, state) }];
    });
  }

  /** The ? overlay rows of a section: one per table row, or one per set of keys when the row's scopes differ. */
  helpRows(section: HelpSectionId): readonly HelpRow[] {
    return KEY_BINDINGS.filter(row => row.helpSection === section).flatMap(row => this.rowsByKeys(row));
  }

  /** The bindings active in one scope, in table order. */
  inScope(scope: KeyScope): readonly EffectiveBinding[] {
    return this.bindings.get(scope) ?? [];
  }

  /** Every key of the action, joined with '/'; undefined when `scope` binds none. */
  keyText(action: KeyAction, scope: KeyScope): string | undefined {
    return joinKeys(this.textsOf(action, scope));
  }

  /** The action `scope` gives the key; a binding that takes any other key comes last. */
  resolve(input: string, key: Key, scope: KeyScope): KeyAction | undefined {
    const bindings = this.inScope(scope);

    const bound = bindings.find(
      ({ keys }) => keys !== ANY_OTHER_KEY && keys.some(spec => keySpecMatches(spec, input, key))
    );

    return (bound ?? bindings.find(({ keys }) => keys === ANY_OTHER_KEY))?.row.action;
  }

  private conflictsIn(scope: KeyScope): KeyConflict[] {
    const owners = new Map<string, KeyAction>();
    const conflicts: KeyConflict[] = [];

    for (const { row, keys } of this.inScope(scope)) {
      for (const { text } of keys === ANY_OTHER_KEY ? [] : keys) {
        const owner = owners.get(text);
        if (owner === undefined) {
          owners.set(text, row.action);
        } else {
          conflicts.push({ scope, key: text, actions: [owner, row.action] });
        }
      }
    }

    return conflicts;
  }

  private rowsByKeys(row: KeyBinding<KeyAction>): HelpRow[] {
    const scopesByKey = new Map<string, KeyScope[]>();

    for (const scope of row.scopes) {
      const key = this.keyText(row.action, scope) ?? UNBOUND_TEXT;
      scopesByKey.set(key, [...(scopesByKey.get(key) ?? []), scope]);
    }

    return [...scopesByKey].map(([key, scopes]) => ({
      key,
      description: scopesByKey.size === 1 ? row.description : `${row.description} (in ${scopes.join(', ')})`,
    }));
  }

  private textsOf(action: KeyAction, scope: KeyScope, anyOtherKey = ANY_OTHER_KEY_TEXT): readonly string[] {
    const binding = this.inScope(scope).find(({ row }) => row.action === action);

    return binding === undefined ? [] : keyTexts(binding, anyOtherKey);
  }
}

export const DEFAULT_KEY_BINDINGS: KeyBindingSet = KeyBindingSet.defaults();
