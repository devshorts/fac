import type { KeyScope } from './key-scopes.js';

/** The ? overlay section of a row. Every row names exactly one, so sections partition the table by construction. */
export type HelpSectionId =
  | 'confirm'
  | 'context'
  | 'control'
  | 'decisions'
  | 'everywhere'
  | 'files'
  | 'gate'
  | 'gate-talk'
  | 'graph'
  | 'help'
  | 'input'
  | 'inside-tab'
  | 'list'
  | 'new-task'
  | 'prompt'
  | 'queue'
  | 'stage-pick'
  | 'tabs'
  | 'task-actions'
  | 'timing'
  | 'views';

export interface HelpSection {
  readonly id: HelpSectionId;
  readonly heading: string;
}

/** The keys of a binding that takes every key the other bindings of its scope leave. */
export const ANY_OTHER_KEY = 'any-other-key';

export interface FooterEntry<A extends string> {
  readonly label: string;
  /** Shown instead of `label` while the scope's text input is empty; defaults to `label`. */
  readonly emptyLabel?: string;
  /** Shown instead of `label` while the gate with the keys asks no questions; defaults to `label`. */
  readonly noQuestionsLabel?: string;
  /** Footer scopes; defaults to all of the binding's scopes. */
  readonly scopes?: readonly KeyScope[];
  /** Actions whose keys the entry shows, in order; defaults to the row's own action. */
  readonly actions?: readonly A[];
  /** Keys shown per action; defaults to 1. */
  readonly count?: number;
  /** Place in the footer, lowest first; 0 by default, and equal places keep table order. */
  readonly order?: number;
  /** The label is what the pause key does to the selected task; left out when the footer names no effect. */
  readonly namesPauseEffect?: boolean;
  /** Shown only while the talk pane shows. */
  readonly needsGateTalk?: boolean;
}

export interface KeyBinding<A extends string> {
  readonly action: A;
  /** Where the binding is active. */
  readonly scopes: readonly KeyScope[];
  /** Default keys as canonical key specs (see key-spec.ts). */
  readonly keys: readonly string[] | typeof ANY_OTHER_KEY;
  /** One line for the ? overlay; under 70 characters so the overlay does not wrap it. */
  readonly description: string;
  /** Present only on rows the footer shows: at most four per scope. The ? overlay lists every row. */
  readonly footer?: FooterEntry<A>;
  readonly helpSection: HelpSectionId;
}

/** The rows of one help section, for placing a feature's rows in the key table. */
export function sectionRows<A extends string>(
  bindings: readonly KeyBinding<A>[],
  section: HelpSectionId
): readonly KeyBinding<A>[] {
  return bindings.filter(row => row.helpSection === section);
}
