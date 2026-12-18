import { z } from 'zod';

import type { ConfigIssue } from '../config/loader.js';

import { DEFAULT_KEY_BINDINGS, type KeyBindingSet, type KeyOverrides } from './key-binding-set.js';
import { ANY_OTHER_KEY } from './key-binding.js';
import { type KeyAction, TEXT_SCOPE_TARGETS, type TextKeyScope } from './key-bindings.js';
import { KEY_SCOPES, type KeyScope } from './key-scopes.js';
import { type KeySpec, parseKeySpec, typesText } from './key-spec.js';

/** A context or the whole file; an empty one reads as null. */
const MappingSchema = z.record(z.string(), z.unknown()).nullable();
const KeyListSchema = z.array(z.unknown());
/** YAML reads an unquoted digit as a number. */
const KeyTextSchema = z.union([z.string(), z.int().min(0).max(9)]).transform(String);

type IssuePath = readonly PropertyKey[];

/** `dashboard.approve[0]`: list positions in brackets. */
function formatPath(segments: IssuePath): string {
  return segments
    .map((segment, index) =>
      typeof segment === 'number' ? `[${segment}]` : `${index === 0 ? '' : '.'}${String(segment)}`
    )
    .join('');
}

/** Contexts fac used to have; a file that still names one loads without a problem. */
export const RETIRED_KEY_SCOPES: readonly string[] = ['new-task-choice'];

function isKeyScope(name: string): name is KeyScope {
  return (KEY_SCOPES as readonly string[]).includes(name);
}

function isTextScope(scope: KeyScope): scope is TextKeyScope {
  return Object.hasOwn(TEXT_SCOPE_TARGETS, scope);
}

/** Turns a parsed document into overrides, collecting every problem instead of stopping at the first. */
export class KeybindingsReader {
  readonly issues: ConfigIssue[] = [];

  constructor(private readonly file: string) {}

  overrides(document: unknown): KeyOverrides {
    const overrides = new Map<KeyScope, ReadonlyMap<KeyAction, readonly KeySpec[]>>();

    for (const [context, actions] of Object.entries(this.shaped(MappingSchema, document, []) ?? {})) {
      if (isKeyScope(context)) {
        overrides.set(context, this.contextKeys(context, actions));
      } else if (!RETIRED_KEY_SCOPES.includes(context)) {
        this.report([context], `unknown context; valid contexts: ${KEY_SCOPES.join(', ')}`);
      }
    }

    return overrides;
  }

  reportConflicts(keys: KeyBindingSet): void {
    for (const { scope, key, actions } of keys.conflicts()) {
      this.report([scope], `${key} is bound to both ${actions.join(' and ')}`);
    }
  }

  private contextKeys(scope: KeyScope, actions: unknown): ReadonlyMap<KeyAction, readonly KeySpec[]> {
    const keys = new Map<KeyAction, readonly KeySpec[]>();

    for (const [name, list] of Object.entries(this.shaped(MappingSchema, actions, [scope]) ?? {})) {
      const action = this.remappableAction(scope, name);
      if (action !== undefined) {
        keys.set(action, this.keyList(scope, list, [scope, name]));
      }
    }

    return keys;
  }

  private keyList(scope: KeyScope, list: unknown, at: IssuePath): KeySpec[] {
    const entries = this.shaped(KeyListSchema, list, at) ?? [];

    return entries.flatMap((entry, index) => this.keySpec(scope, entry, [...at, index]) ?? []);
  }

  private keySpec(scope: KeyScope, entry: unknown, at: IssuePath): KeySpec | undefined {
    const text = KeyTextSchema.safeParse(entry);
    if (!text.success) {
      this.report(at, 'expected a key spec string');

      return undefined;
    }
    const spec = parseKeySpec(text.data);
    if (!spec.ok) {
      this.report(at, spec.reason);

      return undefined;
    }
    if (isTextScope(scope) && typesText(spec.value)) {
      this.report(at, `"${spec.value.text}" is text in ${TEXT_SCOPE_TARGETS[scope]}; add ctrl or alt`);

      return undefined;
    }

    return spec.value;
  }

  private remappableAction(scope: KeyScope, name: string): KeyAction | undefined {
    const bindings = DEFAULT_KEY_BINDINGS.inScope(scope);
    const binding = bindings.find(({ row }) => row.action === name);
    if (binding === undefined) {
      const valid = bindings.filter(({ keys }) => keys !== ANY_OTHER_KEY).map(({ row }) => row.action);
      this.report([scope, name], `unknown action in ${scope}; valid actions: ${valid.join(', ')}`);

      return undefined;
    }
    if (binding.keys === ANY_OTHER_KEY) {
      this.report([scope, name], 'not remappable; any other key closes the help');

      return undefined;
    }

    return binding.row.action;
  }

  private report(at: IssuePath, message: string): void {
    this.issues.push({ file: this.file, path: formatPath(at), message });
  }

  /** `value` as the schema reads it, or undefined after reporting why it does not fit. */
  private shaped<T>(schema: z.ZodType<T>, value: unknown, at: IssuePath): T | undefined {
    const parsed = schema.safeParse(value);
    if (parsed.success) {
      return parsed.data;
    }

    for (const issue of parsed.error.issues) {
      this.report([...at, ...issue.path], issue.message);
    }

    return undefined;
  }
}
