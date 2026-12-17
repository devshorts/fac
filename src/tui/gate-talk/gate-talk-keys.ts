import type { KeyBinding } from '../key-binding.js';
import type { FeatureDeps, KeyFeature } from '../key-feature.js';
import type { KeyScope } from '../key-scopes.js';

import { requireSelected } from '../key-feature.js';

export type GateTalkAction = 'gate-talk-down' | 'gate-talk-focus' | 'gate-talk-leave' | 'gate-talk-up';

export interface GateTalkControl {
  /** The talk pane shows under the gate questions of the task list. */
  readonly shown: boolean;
  /** The detail pane shows without a message input, because no agent would hear a message. */
  readonly noAgent: boolean;
  /** Gives the input the keys, or says that the pane is hidden. */
  focus(): void;
  scrollBy(lines: -1 | 1): void;
  leave(): void;
}

const GATE_TALK: readonly KeyScope[] = ['gate-talk'];

const FOCUS_ROW: KeyBinding<GateTalkAction> = {
  action: 'gate-talk-focus',
  scopes: ['gate'],
  keys: ['t'],
  description: 'In the gate questions: talk to the agent; the gate stays open',
  footer: { label: 'talk', needsGateTalk: true },
  helpSection: 'gate-talk',
};

/** The input sends with the action of the Chat input, which the key table owns. */
const SEND_ROW: KeyBinding<'send-message'> = {
  action: 'send-message',
  scopes: GATE_TALK,
  keys: ['enter'],
  description: 'Send the message; the gate stays open',
  footer: { label: 'send' },
  helpSection: 'gate-talk',
};

const INPUT_ROWS: readonly KeyBinding<GateTalkAction>[] = [
  {
    action: 'gate-talk-up',
    scopes: GATE_TALK,
    keys: ['up'],
    description: 'Scroll the conversation up',
    footer: { label: 'scroll', actions: ['gate-talk-up', 'gate-talk-down'] },
    helpSection: 'gate-talk',
  },
  {
    action: 'gate-talk-down',
    scopes: GATE_TALK,
    keys: ['down'],
    description: 'Scroll the conversation down',
    helpSection: 'gate-talk',
  },
  {
    action: 'gate-talk-leave',
    scopes: GATE_TALK,
    keys: ['esc'],
    description: 'Leave the message input; the draft stays',
    footer: { label: 'leave input' },
    helpSection: 'gate-talk',
  },
];

/** Every row of the talk pane in the order the footer and the help show them. */
export const GATE_TALK_ROWS: readonly KeyBinding<'send-message' | GateTalkAction>[] = [
  FOCUS_ROW,
  SEND_ROW,
  ...INPUT_ROWS,
];

function focusInput(deps: FeatureDeps<GateTalkAction>, talk: GateTalkControl): void {
  if (talk.noAgent) {
    const { task } = requireSelected(deps);
    deps.controls.notify(`${task.id} has no agent to talk to; reply or approve instead.`);

    return;
  }
  talk.focus();
}

/** The conversation and the message input under the gate questions of the task list's detail pane. */
export const GATE_TALK_KEYS: KeyFeature<GateTalkAction, GateTalkControl> = {
  bindings: [FOCUS_ROW, ...INPUT_ROWS],
  helpSections: [{ id: 'gate-talk', heading: 'In the task list: talking at a gate' }],
  changesTasks: {
    'gate-talk-focus': false,
    'gate-talk-up': false,
    'gate-talk-down': false,
    'gate-talk-leave': false,
  },
  handlers: (deps, talk) => ({
    'gate-talk-focus': () => {
      focusInput(deps, talk);
    },
    'gate-talk-up': () => {
      talk.scrollBy(-1);
    },
    'gate-talk-down': () => {
      talk.scrollBy(1);
    },
    'gate-talk-leave': () => {
      talk.leave();
    },
  }),
};
