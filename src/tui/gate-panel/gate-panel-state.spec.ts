import { describe, expect, it } from 'vitest';

import type { GateQuestions } from '../../tasks/gate-questions.js';

import { GateFixture } from '../../testing/gate-fixture.js';
import { gateKey, initialGatePanel } from './gate-panel-state.js';

const GATE = GateFixture.validGate();

describe('gateKey', () => {
  it.each<[string, Partial<GateQuestions>]>([
    ['the same gate read again', {}],
    ['another summary', { summary: 'Something else.' }],
    ['published boards', { artifact: { boards: ['overview'], published: 'https://example.com/canvas' } }],
  ])('stays the same for %s', (_name, change) => {
    expect(gateKey({ ...structuredClone(GATE), ...change })).toBe(gateKey(GATE));
  });

  it.each<[string, Partial<GateQuestions>]>([
    ['another stage', { stage: 'weigh-options' }],
    ['fewer questions', { questions: GATE.questions.slice(0, 1) }],
    ['another question text', { questions: GATE.questions.map(item => ({ ...item, question: 'Really?' })) }],
  ])('changes with %s', (_name, change) => {
    expect(gateKey({ ...GATE, ...change })).not.toBe(gateKey(GATE));
  });
});

describe('initialGatePanel', () => {
  it('highlights the first option of the first question', () => {
    expect(initialGatePanel(GATE)).toEqual({ highlight: { question: 0, option: 0 } });
  });

  it('highlights nothing without questions', () => {
    expect(initialGatePanel({ ...GATE, questions: [] })).toEqual({ highlight: undefined });
  });
});
