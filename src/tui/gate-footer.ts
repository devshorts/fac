import type { ModeKind } from './app-mode.js';
import type { GateTarget } from './gate-panel/gate-panel-state.js';
import type { FooterItem, KeyBindingSet } from './key-binding-set.js';
import type { KeyAction } from './key-bindings.js';
import type { KeyScope } from './key-scopes.js';

import { hasBoards } from '../tasks/gate-questions.js';

/** What a gate changes in the footer of the scope that has the keys. */
export interface GateFooter {
  /** Drawn before the scope's own items. */
  readonly lead?: FooterItem;
  /** Actions whose footer items are not shown. */
  readonly hidden?: readonly KeyAction[];
  /** The gate with the keys asks no questions. */
  readonly noQuestions?: boolean;
}

export interface GateFooterRequest {
  readonly mode: ModeKind;
  readonly scope: KeyScope;
  /** The selected task's valid gate on the dashboard. */
  readonly target: GateTarget | undefined;
  readonly keyBindings: KeyBindingSet;
}

/** The items the list gives up so that `a approve` fits at 80 columns and `? help` at 120. */
const HIDDEN_BESIDE_HINT: readonly KeyAction[] = ['search', 'queue-up'];

/**
 * While the list has the keys, the footer starts with the key that moves into the gate. A gate with no questions has
 * nothing to pick, one without boards has none to open, and a prompt over the dashboard has no file to scroll.
 */
export function gateFooter({ mode, scope, target, keyBindings }: GateFooterRequest): GateFooter {
  if (target === undefined) {
    return {};
  }
  const noQuestions = target.gate.questions.length === 0;
  if (scope === 'gate') {
    const hidden: readonly KeyAction[] = [
      ...(noQuestions ? (['gate-pick'] as const) : []),
      ...(hasBoards(target.gate) ? [] : (['open-boards'] as const)),
    ];

    return { ...(noQuestions ? { noQuestions } : {}), ...(hidden.length === 0 ? {} : { hidden }) };
  }
  if (scope === 'confirm') {
    return { hidden: ['nav-up'] };
  }
  const key = keyBindings.firstKey('focus-gate', 'dashboard');
  if (scope !== 'dashboard' || mode !== 'browse' || key === undefined) {
    return {};
  }

  return { lead: { key, label: noQuestions ? 'open the gate' : 'answer questions' }, hidden: HIDDEN_BESIDE_HINT };
}
