import { describe, expect, it } from 'vitest';

import type { GateQuestions } from '../../tasks/gate-questions.js';

import { GateFixture } from '../../testing/gate-fixture.js';
import { EMPTY_EDITOR } from '../line-editor.js';
import {
  answeredCount,
  gateAnswers,
  gateIdentity,
  gateKey,
  type GatePanelState,
  highlightedOwnText,
  highlightsOther,
  initialGatePanel,
  isAnswered,
  type KeptPanel,
  lapsedPanels,
  pickHighlighted,
  sameGate,
  typeOwnText,
} from './gate-panel-state.js';

const GATE = GateFixture.validGate('weigh-options');
const PICK_ONE = 0;
const PICK_ANY = 1;
const OTHER = 2;

/** One press on an option of a question, or text typed as its own answer. */
type Press = { readonly pick: number } | { readonly type: string };

function highlighting(state: GatePanelState, question: number, option: number): GatePanelState {
  return { ...state, highlight: { question, option } };
}

/** The state after the presses on one question, from `start`. */
function after(question: number, presses: readonly Press[], start = initialGatePanel(GATE)): GatePanelState {
  return presses.reduce(
    (state, press) =>
      'pick' in press
        ? pickHighlighted(GATE, highlighting(state, question, press.pick))
        : typeOwnText(GATE, highlighting(state, question, OTHER), { text: press.type }),
    start
  );
}

describe('gateKey', () => {
  it.each<[string, Partial<GateQuestions>]>([
    ['the same gate read again', {}],
    ['another summary', { summary: 'Something else.' }],
    ['published boards', { artifact: { boards: ['overview'], published: 'https://example.com/canvas' } }],
  ])('stays the same for %s', (_name, change) => {
    expect(gateKey({ ...structuredClone(GATE), ...change })).toBe(gateKey(GATE));
  });

  it.each<[string, Partial<GateQuestions>]>([
    ['another stage', { stage: 'another-stage' }],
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
  it('highlights the first option and has no picks', () => {
    const nothing = { options: [], other: EMPTY_EDITOR };

    expect(initialGatePanel(GATE)).toEqual({ highlight: { question: 0, option: 0 }, picks: [nothing, nothing] });
  });

  it('highlights nothing without questions', () => {
    expect(initialGatePanel({ ...GATE, questions: [] })).toEqual({ highlight: undefined, picks: [] });
  });
});

describe('picking', () => {
  it.each<{
    name: string;
    question: number;
    presses: Press[];
    options: number[];
    text?: string;
    answered: boolean;
  }>([
    { name: 'picks one option', question: PICK_ONE, presses: [{ pick: 1 }], options: [1], answered: true },
    {
      name: 'replaces the pick with a second one',
      question: PICK_ONE,
      presses: [{ pick: 0 }, { pick: 1 }],
      options: [1],
      answered: true,
    },
    {
      name: 'clears the picked option',
      question: PICK_ONE,
      presses: [{ pick: 1 }, { pick: 1 }],
      options: [],
      answered: false,
    },
    {
      name: 'replaces the pick with own text',
      question: PICK_ONE,
      presses: [{ pick: 1 }, { type: 'SQLite' }],
      options: [],
      text: 'SQLite',
      answered: true,
    },
    {
      name: 'keeps own text as a draft under a pick',
      question: PICK_ONE,
      presses: [{ type: 'SQLite' }, { pick: 0 }],
      options: [0],
      text: 'SQLite',
      answered: true,
    },
    {
      name: 'returns to the draft when the pick is cleared',
      question: PICK_ONE,
      presses: [{ type: 'SQLite' }, { pick: 0 }, { pick: 0 }],
      options: [],
      text: 'SQLite',
      answered: true,
    },
    {
      name: 'makes the draft the answer when Other is picked',
      question: PICK_ONE,
      presses: [{ type: 'SQLite' }, { pick: 0 }, { pick: OTHER }],
      options: [],
      text: 'SQLite',
      answered: true,
    },
    {
      name: 'keeps the pick when Other is picked without text',
      question: PICK_ONE,
      presses: [{ pick: 1 }, { pick: OTHER }],
      options: [1],
      answered: true,
    },
    {
      name: 'keeps the pick when the text is blank',
      question: PICK_ONE,
      presses: [{ pick: 1 }, { type: '  ' }],
      options: [1],
      text: '  ',
      answered: true,
    },
    {
      name: 'does not count blank text',
      question: PICK_ONE,
      presses: [{ type: '  ' }],
      options: [],
      text: '  ',
      answered: false,
    },
    {
      name: 'picks several options in file order',
      question: PICK_ANY,
      presses: [{ pick: 1 }, { pick: 0 }],
      options: [0, 1],
      answered: true,
    },
    {
      name: 'unpicks one of several',
      question: PICK_ANY,
      presses: [{ pick: 0 }, { pick: 1 }, { pick: 0 }],
      options: [1],
      answered: true,
    },
    {
      name: 'keeps the picks beside own text',
      question: PICK_ANY,
      presses: [{ pick: 0 }, { type: 'XML' }, { pick: OTHER }],
      options: [0],
      text: 'XML',
      answered: true,
    },
    {
      name: 'is answered by own text alone',
      question: PICK_ANY,
      presses: [{ type: 'XML' }],
      options: [],
      text: 'XML',
      answered: true,
    },
  ])('$name', ({ question, presses, options, text = '', answered }) => {
    const state = after(question, presses);
    const picks = state.picks[question];
    const asked = GATE.questions[question];

    expect(picks).toEqual({ options, other: { text } });
    expect(asked !== undefined && picks !== undefined && isAnswered(asked, picks)).toBe(answered);
    expect(answeredCount(GATE, state)).toEqual({ answered: answered ? 1 : 0, total: 2 });
  });

  it('changes nothing without a highlight', () => {
    const gate = { ...GATE, questions: [] };
    const state = initialGatePanel(gate);

    expect(pickHighlighted(gate, state)).toEqual(state);
    expect(typeOwnText(gate, state, { text: 'SQLite' })).toEqual(state);
    expect(highlightedOwnText(state)).toEqual(EMPTY_EDITOR);
  });

  it('knows the highlighted Other and its text', () => {
    const state = after(PICK_ANY, [{ type: 'XML' }]);

    expect(highlightsOther(GATE, state)).toBe(true);
    expect(highlightedOwnText(state)).toEqual({ text: 'XML' });
    expect(highlightsOther(GATE, highlighting(state, PICK_ANY, 1))).toBe(false);
    expect(highlightedOwnText(highlighting(state, PICK_ONE, OTHER))).toEqual(EMPTY_EDITOR);
  });
});

describe('gateAnswers', () => {
  it.each<{ name: string; one: Press[]; any: Press[]; answers: Record<string, string | string[]> }>([
    { name: 'the exact label', one: [{ pick: 0 }], any: [], answers: { store: 'Redis (Recommended)' } },
    { name: 'trimmed own text', one: [{ type: '  SQLite ' }], any: [], answers: { store: 'SQLite' } },
    {
      name: 'the pick and not the draft under it',
      one: [{ type: 'SQLite' }, { pick: 1 }],
      any: [],
      answers: { store: 'Postgres' },
    },
    {
      name: 'options in file order, then own text',
      one: [],
      any: [{ type: ' XML ' }, { pick: 1 }, { pick: 0 }],
      answers: { formats: ['CSV (Recommended)', 'JSON', 'XML'] },
    },
    {
      name: 'a list for one pick of several',
      one: [{ pick: 1 }],
      any: [{ pick: 1 }],
      answers: { store: 'Postgres', formats: ['JSON'] },
    },
    { name: 'nothing for blank text', one: [{ type: ' ' }], any: [{ type: ' ' }], answers: {} },
  ])('sends $name', ({ one, any, answers }) => {
    const state = after(PICK_ANY, any, after(PICK_ONE, one));

    expect(gateAnswers(GATE, state)).toEqual({ answers });
  });
});

describe('lapsedPanels', () => {
  const panel: KeptPanel = { gateKey: gateKey(GATE), state: initialGatePanel(GATE) };
  const waiting = (id: string) => ({ task: { id, status: 'awaiting_gate' as const } });
  const both = [waiting('T-001'), waiting('T-002')];

  it.each([
    { name: 'nothing while both wait', tasks: both, gate: GATE, lapsed: [] },
    {
      name: 'a task that left its gate',
      tasks: [waiting('T-001'), { task: { id: 'T-002', status: 'running' as const } }],
      gate: GATE,
      lapsed: ['T-002'],
    },
    {
      name: 'a task held in a brainstorm',
      tasks: [waiting('T-001'), { task: { id: 'T-002', status: 'brainstorming' as const } }],
      gate: GATE,
      lapsed: ['T-002'],
    },
    {
      name: 'the selected task when its questions change',
      tasks: both,
      gate: { ...GATE, questions: GATE.questions.slice(1) },
      lapsed: ['T-001'],
    },
    {
      name: 'the selected task at another stage',
      tasks: both,
      gate: { ...GATE, stage: 'another-stage' },
      lapsed: ['T-001'],
    },
    { name: 'nothing for another summary', tasks: both, gate: { ...GATE, summary: 'New.' }, lapsed: [] },
    { name: 'nothing for a task missing from the list', tasks: [waiting('T-001')], gate: GATE, lapsed: [] },
    { name: 'nothing while the gate cannot be read', tasks: both, gate: undefined, lapsed: [] },
  ])('names $name', ({ tasks, gate, lapsed }) => {
    const kept = new Map([
      ['T-001', panel],
      ['T-002', panel],
    ]);

    const selected = gate === undefined ? undefined : { taskId: 'T-001', gate };

    expect(lapsedPanels(kept, { tasks, selected })).toEqual(lapsed);
  });
});
