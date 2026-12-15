import { describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import type { GateAnswers, GateQuestions } from './gate-questions.js';
import { formatGateReply, parseGateAnswers, resolveGateAnswers } from './gate-reply.js';

const STORE_QUESTION = 'Which session store should we use?';
const FORMATS_QUESTION = 'Which export formats should we ship?';

const GATE: GateQuestions = {
  stage: 'synthesize',
  summary: 'Pick the store and formats.',
  questions: [
    {
      id: 'store',
      header: 'Store',
      question: STORE_QUESTION,
      multiSelect: false,
      options: [
        { label: 'Redis (Recommended)', description: 'Already in staging.' },
        { label: 'Postgres', description: 'One store.' },
      ],
    },
    {
      id: 'formats',
      header: 'Formats',
      question: FORMATS_QUESTION,
      multiSelect: true,
      options: [
        { label: 'CSV (Recommended)', description: 'Spreadsheets.' },
        { label: 'JSON', description: 'Nested data.' },
      ],
    },
  ],
};

function reply(answers: GateAnswers, gate: GateQuestions = GATE): string {
  return formatGateReply({ answered: resolveGateAnswers(gate, answers), notes: answers.notes });
}

describe('formatGateReply', () => {
  it('formats answers in question order then notes', () => {
    const text = reply({ answers: { formats: ['CSV', 'JSON'], store: 'Redis' }, notes: ' Ship CSV first ' });

    expect(text).toBe(
      [
        'Answers to the gate questions:',
        `- ${STORE_QUESTION} -> Redis (Recommended)`,
        `- ${FORMATS_QUESTION} -> CSV (Recommended), JSON`,
        '',
        'Notes:',
        'Ship CSV first',
      ].join('\n'),
    );
  });

  it('keeps free text verbatim', () => {
    expect(reply({ answers: { store: 'Use Valkey' } })).toContain(`- ${STORE_QUESTION} -> Use Valkey`);
  });

  it('accepts a string for a multiSelect question', () => {
    expect(reply({ answers: { formats: 'JSON' } })).toContain(`- ${FORMATS_QUESTION} -> JSON`);
  });

  it('omits the answers block when only notes are given', () => {
    expect(reply({ answers: {}, notes: 'Looks good.' })).toBe('Notes:\nLooks good.');
  });

  it('omits the notes block when notes are blank', () => {
    expect(reply({ answers: { store: 'Postgres' }, notes: '  ' })).toBe(
      `Answers to the gate questions:\n- ${STORE_QUESTION} -> Postgres`,
    );
  });
});

describe('resolveGateAnswers', () => {
  it('keys each answered question by id in gate order with canonical labels', () => {
    const answered = resolveGateAnswers(GATE, { answers: { formats: ['JSON', 'Avro'], store: 'Redis' } });

    expect(answered).toEqual([
      { id: 'store', question: STORE_QUESTION, choices: ['Redis (Recommended)'] },
      { id: 'formats', question: FORMATS_QUESTION, choices: ['JSON', 'Avro'] },
    ]);
  });

  it.each([
    [{ answers: { nope: 'x' } }, 'Unknown question id "nope"; gate.json has store, formats.'],
    [{ answers: { store: ['Redis'] } }, 'Question "store" takes a single answer; pass a string.'],
  ])('rejects %o', (answers, message) => {
    expect(() => resolveGateAnswers(GATE, answers)).toThrow(new FactoryError(message));
  });

  it('rejects any id when gate.json has no questions', () => {
    const empty: GateQuestions = { ...GATE, questions: [] };

    expect(() => resolveGateAnswers(empty, { answers: { nope: 'x' } })).toThrow(
      new FactoryError('Unknown question id "nope"; gate.json has no questions.'),
    );
  });
});

describe('parseGateAnswers', () => {
  it('parses valid answers', () => {
    expect(parseGateAnswers('{"answers":{"store":"Redis"},"notes":"n"}')).toEqual({
      answers: { store: 'Redis' },
      notes: 'n',
    });
  });

  it.each([
    ['{', /^Could not parse the answers: invalid JSON: /],
    ['{"answers":{}}', /^Could not parse the answers: answers: give at least one answer or a note$/],
    ['{"answers":{"store":""}}', /^Could not parse the answers: answers\.store: an answer cannot be empty$/],
    ['{"answers":{"store":[]}}', /^Could not parse the answers: answers\.store: an answer list cannot be empty$/],
  ])('rejects %s', (raw, message) => {
    expect(() => parseGateAnswers(raw)).toThrow(FactoryError);
    expect(() => parseGateAnswers(raw)).toThrow(message);
  });
});
