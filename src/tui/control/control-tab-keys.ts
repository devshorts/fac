import type { HelpSection, KeyBinding } from '../key-binding.js';
import type { KeyActionHandler } from '../key-feature.js';
import type { KeyScope } from '../key-scopes.js';

export type ControlTabAction = 'control-restart' | 'switch-tab';

export interface ControlTabControl {
  switchTab(): void;
  restart(): void;
}

const CONTROL_SCOPES: readonly KeyScope[] = ['control', 'control-ended'];

/**
 * The keys fac keeps while the control tab shows; the session gets every other key. TuiTabs resolves them, so App
 * never dispatches them and they are not in KEY_FEATURES.
 */
export const CONTROL_TAB_KEYS: {
  readonly bindings: readonly KeyBinding<ControlTabAction>[];
  readonly helpSections: readonly HelpSection[];
  readonly handlers: (control: ControlTabControl) => Record<ControlTabAction, KeyActionHandler>;
} = {
  bindings: [
    {
      action: 'switch-tab',
      scopes: CONTROL_SCOPES,
      keys: ['ctrl+\\'],
      description: 'Switch between the tasks and control tabs',
      footer: { label: 'tasks' },
      helpSection: 'control',
    },
    {
      action: 'control-restart',
      scopes: ['control-ended'],
      keys: ['enter'],
      description: 'Start the control session again',
      footer: { label: 'restart' },
      helpSection: 'control',
    },
  ],
  helpSections: [{ id: 'control', heading: 'In the control tab' }],
  handlers: control => ({
    'switch-tab': () => {
      control.switchTab();
    },
    'control-restart': () => {
      control.restart();
    },
  }),
};
