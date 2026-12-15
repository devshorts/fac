import fs from 'node:fs';
import path from 'node:path';

import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

import { FactoryConfigError, type ConfigIssue } from '../config/loader.js';
import { errorMessage, FactoryError } from '../engine/errors.js';
import { DEFAULT_KEY_BINDINGS, KeyBindingSet, type EffectiveBinding, type KeyOverrides } from './key-binding-set.js';
import { ANY_OTHER_KEY, KEY_SCOPES, TEXT_SCOPE_TARGETS, type KeyAction, type KeyScope, type TextKeyScope } from './key-bindings.js';
import { KEY_MODIFIERS, NAMED_KEYS, parseKeySpec, typesText, type KeySpec } from './key-spec.js';
import { wrapLines } from './text/word-wrap.js';

/** A context or the whole file; an empty one reads as null. */
const MappingSchema = z.record(z.string(), z.unknown()).nullable();
const KeyListSchema = z.array(z.unknown());
/** YAML reads an unquoted digit as a number. */
const KeyTextSchema = z.union([z.string(), z.int().min(0).max(9)]).transform(String);

const TEMPLATE_COLUMNS = 80;
const COMMENT_PREFIX = '# ';

const TEMPLATE_GRAMMAR = [
  'fac keybindings. Uncomment an action to change its keys, and keep the quotes.',
  'A listed action replaces its default keys in that context; [] unbinds it.',
  `A key is optional modifiers (${KEY_MODIFIERS.join(', ')}) joined with +, then one printable character or one of: ${NAMED_KEYS.join(', ')}.`,
  'Examples: g, K, ?, shift+up, ctrl+g.',
  `In ${new Intl.ListFormat('en').format(Object.keys(TEXT_SCOPE_TARGETS))}, letters are text: a character or space there needs ctrl or alt.`,
  'macOS terminals never send cmd. alt needs "Use Option as Meta key" (Terminal.app) or "Esc+" (iTerm2).',
  'Run fac keys to see the keys in effect.',
];

type IssuePath = readonly PropertyKey[];

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === code;
}

/** `dashboard.approve[0]`: list positions in brackets. */
function formatPath(segments: IssuePath): string {
  return segments.map((segment, index) => (typeof segment === 'number' ? `[${segment}]` : `${index === 0 ? '' : '.'}${String(segment)}`)).join('');
}

function isKeyScope(name: string): name is KeyScope {
  return (KEY_SCOPES as readonly string[]).includes(name);
}

function isTextScope(scope: KeyScope): scope is TextKeyScope {
  return Object.hasOwn(TEXT_SCOPE_TARGETS, scope);
}

/** Turns a parsed document into overrides, collecting every problem instead of stopping at the first. */
class KeybindingsReader {
  readonly issues: ConfigIssue[] = [];

  constructor(private readonly file: string) {}

  overrides(document: unknown): KeyOverrides {
    const overrides = new Map<KeyScope, ReadonlyMap<KeyAction, readonly KeySpec[]>>();
    for (const [context, actions] of Object.entries(this.shaped(MappingSchema, document, []) ?? {})) {
      if (isKeyScope(context)) overrides.set(context, this.contextKeys(context, actions));
      else this.report([context], `unknown context; valid contexts: ${KEY_SCOPES.join(', ')}`);
    }
    return overrides;
  }

  reportConflicts(keys: KeyBindingSet): void {
    for (const { scope, key, actions } of keys.conflicts()) {
      this.report([scope], `${key} is bound to both ${actions.join(' and ')}`);
    }
  }

  report(at: IssuePath, message: string): void {
    this.issues.push({ file: this.file, path: formatPath(at), message });
  }

  private contextKeys(scope: KeyScope, actions: unknown): ReadonlyMap<KeyAction, readonly KeySpec[]> {
    const keys = new Map<KeyAction, readonly KeySpec[]>();
    for (const [name, list] of Object.entries(this.shaped(MappingSchema, actions, [scope]) ?? {})) {
      const action = this.remappableAction(scope, name);
      if (action !== undefined) keys.set(action, this.keyList(scope, list, [scope, name]));
    }
    return keys;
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

  /** `value` as the schema reads it, or undefined after reporting why it does not fit. */
  private shaped<T>(schema: z.ZodType<T>, value: unknown, at: IssuePath): T | undefined {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) this.report([...at, ...issue.path], issue.message);
    return undefined;
  }
}

function templateHeader(): string {
  const lines = wrapLines(TEMPLATE_GRAMMAR, TEMPLATE_COLUMNS - COMMENT_PREFIX.length);
  return lines.map((line) => `${COMMENT_PREFIX}${line}\n`).join('');
}

function templateLines({ scope, row, keys }: EffectiveBinding): string {
  if (keys === ANY_OTHER_KEY) {
    return `  # (not remappable) ${row.action}: ${DEFAULT_KEY_BINDINGS.keyText(row.action, scope)} - ${row.description}`;
  }
  return `  # ${row.description}\n  # ${row.action}: [${keys.map((spec) => JSON.stringify(spec.text)).join(', ')}]`;
}

/** The user's keybindings.yml: `<context>: { <action>: [<key spec>, ...] }`, merged over the default keys. */
export class KeybindingsFile {
  constructor(readonly file: string) {}

  exists(): boolean {
    return fs.existsSync(this.file);
  }

  /** The keys in effect; the defaults when the file is missing. Throws FactoryConfigError listing every problem. */
  load(): KeyBindingSet {
    const reader = new KeybindingsReader(this.file);
    const yaml = this.readText();
    if (yaml === undefined) return DEFAULT_KEY_BINDINGS;

    const keys = KeyBindingSet.withOverrides(reader.overrides(this.parse(yaml)), this.file);
    reader.reportConflicts(keys);
    if (reader.issues.length > 0) throw this.invalid(reader.issues);
    return keys;
  }

  /** A file that changes nothing: every context with its actions and default keys commented out. */
  static template(): string {
    const contexts = KEY_SCOPES.map((scope) => [`${scope}:`, ...DEFAULT_KEY_BINDINGS.inScope(scope).map(templateLines), ''].join('\n'));
    return [templateHeader(), ...contexts].join('\n');
  }

  /** Writes the template with its directory. Throws FactoryError when the file exists or cannot be written. */
  writeTemplate(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, KeybindingsFile.template(), { flag: 'wx' });
    } catch (error) {
      if (hasCode(error, 'EEXIST') && this.exists()) {
        throw new FactoryError(`${this.file} already exists; edit it, or move it aside and run fac keys --init again.`);
      }
      throw new FactoryError(`Could not write ${this.file}: ${errorMessage(error)}`);
    }
  }

  private readText(): string | undefined {
    try {
      return fs.readFileSync(this.file, 'utf8');
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return undefined;
      throw this.invalid([this.wholeFileIssue(`could not read the file: ${errorMessage(error)}`)]);
    }
  }

  private parse(yaml: string): unknown {
    try {
      return parseYaml(yaml);
    } catch (error) {
      throw this.invalid([this.wholeFileIssue(`invalid YAML: ${errorMessage(error)}`)]);
    }
  }

  private wholeFileIssue(message: string): ConfigIssue {
    return { file: this.file, path: '', message };
  }

  private invalid(issues: readonly ConfigIssue[]): FactoryConfigError {
    return new FactoryConfigError(issues, 'Invalid keybindings');
  }
}
