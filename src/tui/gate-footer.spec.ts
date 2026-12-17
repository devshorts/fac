import { describe, expect, it } from 'vitest';

import { GateFixture } from '../testing/gate-fixture.js';
import { customKeys } from '../testing/key-overrides.js';
import { gateFooter, type GateFooterRequest } from './gate-footer.js';
import { DEFAULT_KEY_BINDINGS } from './key-binding-set.js';

const GATE = GateFixture.validGate('weigh-options');
const ASKS = { taskId: 'T-001', gate: GATE };
const SHOWS_BOARDS = { taskId: 'T-001', gate: GateFixture.boardsGate() };
const ASKS_NOTHING = { taskId: 'T-001', gate: { ...GATE, questions: [] } };

function footerOf(request: Partial<GateFooterRequest>) {
  return gateFooter({
    mode: 'browse',
    scope: 'dashboard',
    target: ASKS,
    keyBindings: DEFAULT_KEY_BINDINGS,
    ...request,
  });
}

describe('gateFooter', () => {
  it('leads with the key that answers the questions and makes room for it', () => {
    expect(footerOf({})).toEqual({
      lead: { key: 'right', label: 'answer questions' },
      hidden: ['search', 'queue-up'],
    });
  });

  it('leads with the key that opens a gate with no questions', () => {
    expect(footerOf({ target: ASKS_NOTHING }).lead).toEqual({ key: 'right', label: 'open the gate' });
  });

  it.each<{ name: string; request: Partial<GateFooterRequest> }>([
    { name: 'no gate', request: { target: undefined } },
    { name: 'a line input open', request: { mode: 'line' } },
    { name: 'the keys in the prompt', request: { scope: 'prompt' } },
    { name: 'the keys in questions with boards', request: { scope: 'gate', target: SHOWS_BOARDS } },
    { name: 'the keys in an own answer', request: { scope: 'gate-input' } },
    { name: 'no key bound', request: { keyBindings: customKeys({ dashboard: { 'focus-gate': [] } }) } },
  ])('changes nothing with $name', ({ request }) => {
    expect(footerOf(request)).toEqual({});
  });

  it('leaves picking out of a gate with no questions', () => {
    expect(footerOf({ scope: 'gate', target: ASKS_NOTHING })).toEqual({
      noQuestions: true,
      hidden: ['gate-pick', 'open-boards'],
    });
  });

  it('leaves the boards out of a gate without any', () => {
    expect(footerOf({ scope: 'gate' })).toEqual({ hidden: ['open-boards'] });
  });

  it('leaves scrolling out of an approval over the dashboard', () => {
    expect(footerOf({ scope: 'confirm', mode: 'confirm', target: ASKS_NOTHING })).toEqual({ hidden: ['nav-up'] });
  });
});
