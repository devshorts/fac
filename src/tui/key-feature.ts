import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { HelpSection, KeyBinding } from './key-binding.js';
import type { KeyScope } from './key-scopes.js';
import type { StyledLine } from './text/styled-text.js';

export type KeyActionHandler = () => Promise<void> | void;

export interface StatusReporter {
  readonly notify: (text: string) => void;
  readonly notifyError: (text: string) => void;
}

/** What App gives every feature's handlers. A feature may ask only for keys of its own actions. */
export interface FeatureDeps<A extends string> {
  readonly app: FactoryAppApi;
  readonly selected: TaskView | undefined;
  /** The first key of an action in `scope`, by default where the key was pressed; undefined when it has none there. */
  readonly firstKey: (action: A, scope?: KeyScope) => string | undefined;
  readonly controls: StatusReporter;
}

/** A feature's keys, help and handlers, with an entry per action. Control is what the feature's state hook returns. */
export interface KeyFeature<A extends string, Control> {
  readonly bindings: readonly KeyBinding<A>[];
  readonly helpSections: readonly HelpSection[];
  /**
   * Whether the action can change a task or its files, itself or through the program it opens; App lists the tasks
   * again after those.
   */
  readonly changesTasks: Readonly<Record<A, boolean>>;
  readonly handlers: (deps: FeatureDeps<A>, control: Control) => Record<A, KeyActionHandler>;
}

/** A feature's one-row prompt on the status row. While set, its scope takes the keys and the mouse does nothing. */
export interface FeaturePrompt {
  readonly kind: 'feature-prompt';
  readonly scope: KeyScope;
  /** The row, cut to `width` columns. */
  readonly line: (width: number) => StyledLine;
}

/** Throws when two tables keyed by action share one, which a spread would resolve to the later table silently. */
export function assertDistinctActions(tables: readonly Readonly<Record<string, unknown>>[]): void {
  const seen = new Set<string>();

  for (const action of tables.flatMap(table => Object.keys(table))) {
    if (seen.has(action)) {
      throw new Error(`Two key features declare the action ${action}`);
    }
    seen.add(action);
  }
}

export function requireSelected(deps: { readonly selected: TaskView | undefined }): TaskView {
  if (deps.selected === undefined) {
    throw new Error('No task selected.');
  }

  return deps.selected;
}

/** The key that ran `action`, for status text about it. */
export function pressedKey<A extends string>(deps: Pick<FeatureDeps<A>, 'firstKey'>, action: A): string {
  const key = deps.firstKey(action);
  if (key === undefined) {
    throw new Error(`No key is bound to ${action}`);
  }

  return key;
}
