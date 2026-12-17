import type { ModeKind } from './app-mode.js';
import type { GateTarget } from './gate-panel/gate-panel-state.js';
import type { FooterItem, KeyBindingSet } from './key-binding-set.js';
import type { KeyAction } from './key-bindings.js';
import type { KeyScope } from './key-scopes.js';
import type { ViewTab } from './task-view/task-view-state.js';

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
  /** The shown task's valid gate, on the dashboard or in the task view. */
  readonly target: GateTarget | undefined;
  /** The task view's shown tab; undefined on the dashboard. */
  readonly tab: ViewTab | undefined;
  readonly keyBindings: KeyBindingSet;
}

/** The items the list gives up so that `a approve` fits at 80 columns and `? help` at 120. */
const HIDDEN_BESIDE_HINT: readonly KeyAction[] = ['search', 'queue-up'];

function panelFooter({ gate }: GateTarget): GateFooter {
  const noQuestions = gate.questions.length === 0;

  const hidden: readonly KeyAction[] = [
    ...(noQuestions ? (['gate-pick'] as const) : []),
    ...(hasBoards(gate) ? [] : (['open-boards'] as const)),
  ];

  return { ...(noQuestions ? { noQuestions } : {}), ...(hidden.length === 0 ? {} : { hidden }) };
}

/** The key that moves into the gate from where the keys are, and what it makes the footer leave out. */
function entryOf({ scope, tab, keyBindings }: GateFooterRequest) {
  if (scope === 'dashboard') {
    return { key: keyBindings.firstKey('focus-gate', scope), hidden: HIDDEN_BESIDE_HINT };
  }
  if (scope === 'tabs' && tab === 'gate') {
    return { key: keyBindings.firstKey('nav-down', scope), hidden: ['nav-down'] as const };
  }

  return undefined;
}

/**
 * While the list or the gate's tab label has the keys, the footer starts with the key that moves into the gate. A gate
 * with no questions has nothing to pick, one without boards has none to open, and a prompt over the dashboard or the
 * gate's tab has no file to scroll.
 */
export function gateFooter(request: GateFooterRequest): GateFooter {
  const { mode, scope, target, tab } = request;
  if (target === undefined) {
    return {};
  }
  if (scope === 'gate' || scope === 'gate-tab') {
    return panelFooter(target);
  }
  if (scope === 'confirm') {
    return tab === undefined || tab === 'gate' ? { hidden: ['nav-up'] } : {};
  }
  const entry = mode === 'browse' ? entryOf(request) : undefined;
  if (entry?.key === undefined) {
    return {};
  }
  const label = target.gate.questions.length === 0 ? 'open the gate' : 'answer questions';

  return { lead: { key: entry.key, label }, hidden: entry.hidden };
}
