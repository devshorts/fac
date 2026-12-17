import type { ModeKind } from './app-mode.js';
import type { GateTarget } from './gate-panel/gate-panel-state.js';
import type { FooterItem, FooterState, KeyBindingSet } from './key-binding-set.js';
import type { KeyScope } from './key-scopes.js';
import type { ViewTab } from './task-view/task-view-state.js';

/** What a gate changes in the footer of the scope that has the keys. */
export interface GateFooter extends Pick<FooterState, 'gateTalk' | 'hidden' | 'noQuestions'> {
  /** Drawn before the scope's own items. */
  readonly lead?: FooterItem;
}

export interface GateFooterRequest {
  readonly mode: ModeKind;
  readonly scope: KeyScope;
  /** The shown task's valid gate, on the dashboard or in the task view. */
  readonly target: GateTarget | undefined;
  /** The task view's shown tab; undefined on the dashboard. */
  readonly tab: ViewTab | undefined;
  /** The dashboard's detail pane shows the talk pane. */
  readonly talkShown: boolean;
  readonly keyBindings: KeyBindingSet;
}

function panelFooter({ gate }: GateTarget): GateFooter {
  return gate.questions.length === 0 ? { noQuestions: true, hidden: ['gate-pick'] } : {};
}

/**
 * While the gate's tab label has the keys, the footer starts with the key that moves into the gate. A gate with no
 * questions has nothing to pick, and a prompt over the dashboard or the gate's tab has no file to scroll. In the list,
 * the key that talks takes the place of the one that replies, which moves the task on.
 */
export function gateFooter(request: GateFooterRequest): GateFooter {
  const { mode, scope, target, tab, talkShown, keyBindings } = request;
  if (talkShown && scope === 'dashboard') {
    return { gateTalk: true, hidden: ['focus-prompt'] };
  }
  if (target === undefined) {
    return {};
  }
  if (scope === 'gate' || scope === 'gate-tab') {
    return { ...panelFooter(target), ...(talkShown ? { gateTalk: true } : {}) };
  }
  if (scope === 'confirm') {
    return tab === undefined || tab === 'gate' ? { hidden: ['nav-up'] } : {};
  }
  const onGateTabLabel = mode === 'browse' && scope === 'tabs' && tab === 'gate';
  const key = onGateTabLabel ? keyBindings.firstKey('nav-down', scope) : undefined;
  if (key === undefined) {
    return {};
  }
  const label = target.gate.questions.length === 0 ? 'open the gate' : 'answer questions';

  return { lead: { key, label }, hidden: ['nav-down'] };
}
