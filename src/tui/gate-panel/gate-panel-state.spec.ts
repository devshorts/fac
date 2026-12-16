import { describe, expect, it } from 'vitest';

import type { GateQuestions } from '../../tasks/gate-questions.js';

import { GateFixture } from '../../testing/gate-fixture.js';
import { gateIdentity, gateKey, initialGatePanel, sameGate } from './gate-panel-state.js';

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

describe('sameGate', () => {
  const shown = gateIdentity({ taskId: 'T-001', gate: GATE });
  const ungated = gateIdentity({ taskId: 'T-001', gate: undefined });

  it.each([
    { name: 'the gate read again', stored: gateIdentity({ taskId: 'T-001', gate: structuredClone(GATE) }), same: true },
    { name: 'the same questions of another task', stored: { ...shown, taskId: 'T-002' }, same: false },
    { name: 'other questions', stored: { ...shown, gateKey: 'old' }, same: false },
    { name: 'the task without a gate', stored: ungated, same: false },
    { name: 'nothing stored', stored: undefined, same: false },
  ])('compares $name', ({ stored, same }) => {
    expect(sameGate(stored, shown)).toBe(same);
  });

  it('matches a task without a gate to itself', () => {
    expect(sameGate(ungated, { ...ungated })).toBe(true);
  });

  it('matches nothing to no gate on screen', () => {
    expect(sameGate(undefined, undefined)).toBe(false);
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
