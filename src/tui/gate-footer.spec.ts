import { describe, expect, it } from 'vitest';

import { GateFixture } from '../testing/gate-fixture.js';
import { customKeys } from '../testing/key-overrides.js';
import { gateFooter, type GateFooterRequest } from './gate-footer.js';
import { DEFAULT_KEY_BINDINGS } from './key-binding-set.js';

const GATE = GateFixture.validGate('weigh-options');
const ASKS = { taskId: 'T-001', gate: GATE };
const ASKS_NOTHING = { taskId: 'T-001', gate: { ...GATE, questions: [] } };

function footerOf(request: Partial<GateFooterRequest>) {
  return gateFooter({
    mode: 'browse',
    scope: 'dashboard',
    target: ASKS,
    tab: undefined,
    talkShown: false,
    keyBindings: DEFAULT_KEY_BINDINGS,
    ...request,
  });
}

describe('gateFooter', () => {
  it.each<{ name: string; request: Partial<GateFooterRequest> }>([
    { name: 'the keys in the list', request: {} },
    { name: 'no gate', request: { scope: 'tabs', tab: 'gate', target: undefined } },
    { name: 'the keys in the prompt', request: { scope: 'prompt' } },
    { name: 'the keys in questions', request: { scope: 'gate' } },
    { name: 'the keys in an own answer', request: { scope: 'gate-input' } },
    { name: 'another tab shown', request: { scope: 'tabs', tab: 'chat' } },
    { name: 'a line input open on the gate tab', request: { mode: 'line', scope: 'tabs', tab: 'gate' } },
    { name: 'the keys in the prompt of the gate tab', request: { scope: 'gate-tab-prompt', tab: 'gate' } },
    { name: 'an approval over a file', request: { scope: 'confirm', mode: 'confirm', tab: 'context' } },
    {
      name: 'no key bound',
      request: { scope: 'tabs', tab: 'gate', keyBindings: customKeys({ tabs: { 'nav-down': [] } }) },
    },
  ])('changes nothing with $name', ({ request }) => {
    expect(footerOf(request)).toEqual({});
  });

  it('leaves picking out of a gate with no questions', () => {
    expect(footerOf({ scope: 'gate', target: ASKS_NOTHING })).toEqual({
      noQuestions: true,
      hidden: ['gate-pick'],
    });
  });

  it.each([ASKS, undefined])('names the talk key in place of the reply key in the list, with target %j', target => {
    expect(footerOf({ target, talkShown: true })).toEqual({ gateTalk: true, hidden: ['focus-prompt'] });
  });

  it('names the talk key in the questions', () => {
    expect(footerOf({ scope: 'gate', talkShown: true })).toEqual({ gateTalk: true });

    expect(footerOf({ scope: 'gate', target: ASKS_NOTHING, talkShown: true })).toEqual({
      gateTalk: true,
      noQuestions: true,
      hidden: ['gate-pick'],
    });
  });

  it.each([undefined, 'gate'] as const)('leaves scrolling out of an approval with no file, on tab %s', tab => {
    expect(footerOf({ scope: 'confirm', mode: 'confirm', target: ASKS_NOTHING, tab })).toEqual({ hidden: ['nav-up'] });
  });

  it("leads with the key that enters the gate tab, in place of the tab bar's own item", () => {
    expect(footerOf({ scope: 'tabs', tab: 'gate' })).toEqual({
      lead: { key: 'down', label: 'answer questions' },
      hidden: ['nav-down'],
    });

    expect(footerOf({ scope: 'tabs', tab: 'gate', target: ASKS_NOTHING }).lead?.label).toBe('open the gate');
  });

  it('hides in the gate tab what it hides on the dashboard', () => {
    for (const target of [ASKS, ASKS_NOTHING]) {
      expect(footerOf({ scope: 'gate-tab', tab: 'gate', target })).toEqual(footerOf({ scope: 'gate', target }));
    }
  });
});
